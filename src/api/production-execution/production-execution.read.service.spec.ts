import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { OrderBy } from '../../constants/app.constant.js';
import { FilesService } from '../files/files.service.js';
import { OperationAccessService } from '../operations/operation-access.service.js';
import { ProductionJobsService } from '../production-jobs/production-jobs.service.js';
import { ProductionExecutionService } from './production-execution.service.js';

// `ProductionJobsService` kéo theo `PdfRendererService` và puppeteer (chỉ có bản ESM).
vi.mock('../production-jobs/production-jobs.service.js', () => ({
  ProductionJobsService: class {},
}));

const payload = {
  sub: 'credential-id',
  userId: 'user-id',
} as JwtPayloadType;
const productionJobId = 'production-job-id';
const operationId = 'operation-id';
const pageOptions = { limit: 10, page: 1, order: OrderBy.ASC };

describe('ProductionExecutionService reads', () => {
  let service: ProductionExecutionService;
  let operationAccess: {
    getAllowedOperationIds: Mock;
    assertCanAccess: Mock;
    assertOperationAllowed: Mock;
  };
  let productionJobsService: {
    getProductionJobRecord: Mock;
    getProductionJobOperations: Mock;
  };
  let mockDb: {
    select: Mock;
    query: { productionJobOperationReports: { findMany: Mock } };
  };

  // Mỗi lần `db.select` trả kết quả kế tiếp theo đúng thứ tự service gọi.
  const queueSelects = (...selectResults: unknown[]) => {
    for (const selected of selectResults) {
      mockDb.select.mockReturnValueOnce(chainable(selected));
    }
  };
  const forbid = () => new AppException(ErrorCode.E279, HttpStatus.FORBIDDEN);
  const failureOf = async (pending: Promise<unknown>) => {
    try {
      await pending;
    } catch (error) {
      const exception = error as AppException;
      return {
        status: exception.getStatus(),
        errorCode: (exception.getResponse() as { errorCode?: string })
          .errorCode,
      };
    }
    throw new Error('expected the call to throw');
  };

  beforeEach(async () => {
    operationAccess = {
      getAllowedOperationIds: vi.fn().mockResolvedValue(null),
      assertCanAccess: vi.fn().mockResolvedValue(undefined),
      assertOperationAllowed: vi.fn(),
    };
    productionJobsService = {
      getProductionJobRecord: vi.fn(),
      getProductionJobOperations: vi.fn(),
    };
    mockDb = {
      // Truy vấn con không được await (exists, as) nhận kết quả rỗng mặc định.
      select: chainableMock([]),
      query: { productionJobOperationReports: { findMany: vi.fn() } },
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProductionExecutionService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: {} },
        { provide: OperationAccessService, useValue: operationAccess },
        { provide: ProductionJobsService, useValue: productionJobsService },
      ],
    }).compile();
    service = moduleRef.get(ProductionExecutionService);
  });

  describe('getOperations', () => {
    it('returns no tile and queries nothing for a caller with no assigned operation', async () => {
      operationAccess.getAllowedOperationIds.mockResolvedValue([]);

      await expect(service.getOperations({}, payload)).resolves.toEqual([]);

      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('resolves the scope from the caller payload', async () => {
      operationAccess.getAllowedOperationIds.mockResolvedValue([]);

      await service.getOperations({}, payload);

      expect(operationAccess.getAllowedOperationIds).toHaveBeenCalledWith(
        payload,
      );
    });

    it('adds the waiting part count to each tile and defaults it to 0', async () => {
      queueSelects(
        [], // truy vấn con trạng thái công đoạn, không được await
        [
          {
            operationId: 'cutting',
            code: 'CUT',
            name: 'Cắt',
            type: 'INHOUSE',
            remainingJobCount: 3,
            notDoneJobCount: 2,
            overdueJobCount: 1,
          },
          {
            operationId: 'welding',
            code: 'WLD',
            name: 'Hàn',
            type: 'INHOUSE',
            remainingJobCount: 1,
            notDoneJobCount: 1,
            overdueJobCount: 0,
          },
        ],
        [{ operationId: 'cutting', waitingPartCount: 4 }],
      );

      const tiles = await service.getOperations({}, payload);

      expect(tiles).toHaveLength(2);
      expect(tiles[0]).toMatchObject({
        operationId: 'cutting',
        remainingJobCount: 3,
        notDoneJobCount: 2,
        overdueJobCount: 1,
        waitingPartCount: 4,
        isBusiest: true,
      });
      expect(tiles[1]).toMatchObject({
        operationId: 'welding',
        waitingPartCount: 0,
        isBusiest: false,
      });
    });

    it('drops columns that the response DTO does not expose', async () => {
      queueSelects(
        [],
        [
          {
            operationId: 'cutting',
            code: 'CUT',
            name: 'Cắt',
            type: 'INHOUSE',
            remainingJobCount: 1,
            notDoneJobCount: 0,
            overdueJobCount: 0,
            internalColumn: 'leak',
          },
        ],
        [],
      );

      const [tile] = await service.getOperations({}, payload);

      expect(tile).not.toHaveProperty('internalColumn');
    });

    it('counts the waiting parts over the same allowed operations as the tiles', async () => {
      operationAccess.getAllowedOperationIds.mockResolvedValue(['cutting']);
      const waitingSpy = vi
        .spyOn(service, 'getWaitingPartCountByOperationId')
        .mockResolvedValue(new Map());
      queueSelects([], []);

      await service.getOperations({}, payload);

      expect(waitingSpy).toHaveBeenCalledWith(['cutting']);
    });
  });

  describe('getWaitingPartCountByOperationId', () => {
    it('returns an empty map without a query when no operation is allowed', async () => {
      const waitingCounts = await service.getWaitingPartCountByOperationId([]);

      expect(waitingCounts.size).toBe(0);
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it.each([null, ['cutting']])(
      'queries the waiting parts for the scope %j',
      async (allowedOperationIds) => {
        queueSelects([]);

        await service.getWaitingPartCountByOperationId(allowedOperationIds);

        expect(mockDb.select).toHaveBeenCalledTimes(1);
      },
    );

    it('maps the count by operation id and skips rows without an operation', async () => {
      queueSelects([
        { operationId: 'cutting', waitingPartCount: 2 },
        { operationId: null, waitingPartCount: 9 },
        { operationId: 'welding', waitingPartCount: 5 },
      ]);

      const waitingCounts =
        await service.getWaitingPartCountByOperationId(null);

      expect([...waitingCounts]).toEqual([
        ['cutting', 2],
        ['welding', 5],
      ]);
    });
  });

  describe('getJobs', () => {
    const jobOperationRow = (overrides: Record<string, unknown> = {}) => ({
      jobId: 'job-1',
      jobCode: '26-00001-001',
      operationId: 'cutting',
      operationCode: 'CUT',
      operationName: 'Cắt',
      orderCode: 'SO-1',
      buyerPoNo: null,
      ncrAction: null,
      item: { code: 'SP-1', revision: 'A', name: 'Bàn', price: 1 },
      revision: 'A',
      imageFile: { id: null },
      quantity: 10,
      orderDate: new Date('2026-12-01'),
      dueDate: null,
      jobStatus: 'IN_PROGRESS',
      operationDueDate: null,
      operationStatus: 'NOT_DONE',
      operationEvaluation: null,
      waitingPartCount: 0,
      ...overrides,
    });

    it('checks access to the chosen operation and does not read the scope list', async () => {
      queueSelects([], [], [{ total: 0 }]);

      await service.getJobs({ ...pageOptions, operationId }, payload);

      expect(operationAccess.assertCanAccess).toHaveBeenCalledWith(
        payload,
        operationId,
      );
      expect(operationAccess.getAllowedOperationIds).not.toHaveBeenCalled();
    });

    it('stops with E279 (403) for an operation outside the scope before any query', async () => {
      operationAccess.assertCanAccess.mockRejectedValue(forbid());

      expect(
        await failureOf(
          service.getJobs({ ...pageOptions, operationId }, payload),
        ),
      ).toEqual({ status: HttpStatus.FORBIDDEN, errorCode: ErrorCode.E279 });
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('returns an empty page without a query when no operation is assigned', async () => {
      operationAccess.getAllowedOperationIds.mockResolvedValue([]);

      const page = await service.getJobs(pageOptions, payload);

      expect(page.data).toEqual([]);
      expect(page.pagination.totalRecords).toBe(0);
      expect(operationAccess.assertCanAccess).not.toHaveBeenCalled();
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('maps each job x operation row and builds the pagination from the total', async () => {
      queueSelects(
        [],
        [
          jobOperationRow(),
          jobOperationRow({ jobId: 'job-2', jobCode: '26-00001-002' }),
        ],
        [{ total: 25 }],
      );

      const page = await service.getJobs(pageOptions, payload);

      expect(page.data.map((job) => job.jobCode)).toEqual([
        '26-00001-001',
        '26-00001-002',
      ]);
      expect(page.pagination).toMatchObject({
        totalRecords: 25,
        totalPages: 3,
        limit: 10,
        currentPage: 1,
        nextPage: 2,
      });
    });

    it('exposes only the item reference columns', async () => {
      queueSelects([], [jobOperationRow()], [{ total: 1 }]);

      const page = await service.getJobs(pageOptions, payload);

      expect(page.data[0].item).toEqual({
        code: 'SP-1',
        revision: 'A',
        name: 'Bàn',
      });
    });

    it('turns the all-NULL file of a left join miss into a null image', async () => {
      queueSelects([], [jobOperationRow()], [{ total: 1 }]);

      const page = await service.getJobs(pageOptions, payload);

      expect(page.data[0].image).toBeNull();
    });
  });

  describe('getJob', () => {
    // Bản ghi Job đủ field: schema response bắt buộc đủ, thiếu field là lỗi 500.
    const detail = {
      id: productionJobId,
      code: '26-00001-001',
      productionOrderId: 'production-order-1',
      order: {
        id: 'order-1',
        code: 'SO-1',
        orderDate: new Date('2026-12-01'),
        dueDate: null,
        buyerPoNo: null,
        note: null,
      },
      partner: null,
      ncrAction: null,
      ncrId: null,
      ncrCode: null,
      itemId: 'item-1',
      item: { id: 'item-1', code: 'SP-1', revision: 'A', name: 'Bàn' },
      unit: null,
      quantity: 10,
      status: 'IN_PROGRESS',
      startedBy: null,
      startedAt: null,
      snapshotLoadedAt: null,
      snapshotEditedAt: null,
      operationsApprovedBy: null,
      operationsApprovedAt: null,
      oqcRequestableQuantity: 0,
      productFiles: [],
      createdAt: new Date('2026-12-01'),
      updatedAt: new Date('2026-12-01'),
    };

    it('checks access, then that the job has the operation, then loads the record', async () => {
      queueSelects([{ id: 'job-operation-1' }], []);
      productionJobsService.getProductionJobRecord.mockResolvedValue(detail);

      const job = await service.getJob(productionJobId, operationId, payload);

      expect(operationAccess.assertCanAccess).toHaveBeenCalledWith(
        payload,
        operationId,
      );
      expect(productionJobsService.getProductionJobRecord).toHaveBeenCalledWith(
        productionJobId,
      );
      expect(job).toMatchObject({ id: productionJobId, code: '26-00001-001' });
    });

    it('stops with E279 (403) before looking at the job', async () => {
      operationAccess.assertCanAccess.mockRejectedValue(forbid());

      expect(
        await failureOf(service.getJob(productionJobId, operationId, payload)),
      ).toEqual({ status: HttpStatus.FORBIDDEN, errorCode: ErrorCode.E279 });
      expect(mockDb.select).not.toHaveBeenCalled();
      expect(
        productionJobsService.getProductionJobRecord,
      ).not.toHaveBeenCalled();
    });

    it('stops with E091 (404) when the job has no such operation', async () => {
      queueSelects([]);

      expect(
        await failureOf(service.getJob(productionJobId, operationId, payload)),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E091 });
      expect(
        productionJobsService.getProductionJobRecord,
      ).not.toHaveBeenCalled();
    });

    it('returns a null image when the product has no file (left join returns NULLs)', async () => {
      queueSelects([{ id: 'job-operation-1' }], [{ imageFile: { id: null } }]);
      productionJobsService.getProductionJobRecord.mockResolvedValue(detail);

      const job = await service.getJob(productionJobId, operationId, payload);

      expect(job.image).toBeNull();
    });

    it('returns a null image when the product row is missing', async () => {
      queueSelects([{ id: 'job-operation-1' }], []);
      productionJobsService.getProductionJobRecord.mockResolvedValue(detail);

      const job = await service.getJob(productionJobId, operationId, payload);

      expect(job.image).toBeNull();
    });
  });

  describe('getJobOperations', () => {
    it('delegates to ProductionJobsService with the job and the operation filter', async () => {
      const bomItems = [{ id: 'bom-item-1' }];
      queueSelects([{ id: 'job-operation-1' }]);
      productionJobsService.getProductionJobOperations.mockResolvedValue(
        bomItems,
      );

      await expect(
        service.getJobOperations(productionJobId, operationId, payload),
      ).resolves.toBe(bomItems);

      expect(
        productionJobsService.getProductionJobOperations,
      ).toHaveBeenCalledWith(productionJobId, operationId);
    });

    it('stops with E279 (403) before reading the job', async () => {
      operationAccess.assertCanAccess.mockRejectedValue(forbid());

      expect(
        await failureOf(
          service.getJobOperations(productionJobId, operationId, payload),
        ),
      ).toEqual({ status: HttpStatus.FORBIDDEN, errorCode: ErrorCode.E279 });
      expect(
        productionJobsService.getProductionJobOperations,
      ).not.toHaveBeenCalled();
    });

    it('stops with E091 (404) when the job has no such operation', async () => {
      queueSelects([]);

      expect(
        await failureOf(
          service.getJobOperations(productionJobId, operationId, payload),
        ),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E091 });
      expect(
        productionJobsService.getProductionJobOperations,
      ).not.toHaveBeenCalled();
    });
  });

  describe('getJobOperationReports', () => {
    // `findMany` bị mock nên chỉ câu đếm dựng truy vấn con: `select({ total })` chạy trước, truy vấn con sau.
    const storedReport = (overrides: Record<string, unknown> = {}) => ({
      id: 'report-1',
      productionJobOperationId: 'job-operation-1',
      completedQuantityDelta: 4,
      rejectedQuantityDelta: 1,
      completedDate: new Date('2026-12-01'),
      note: null,
      createdAt: new Date('2026-12-01T03:00:00Z'),
      creatorBy: { id: 'user-1', code: 'NV01', fullName: 'Thợ A' },
      files: [],
      productionJobOperation: {
        id: 'job-operation-1',
        operationId,
        code: 'CUT',
        name: 'Cắt',
        bomItem: { id: 'bom-item-1', code: 'P-1', name: 'Chân bàn' },
      },
      ...overrides,
    });

    it('only asserts the operation filter when one is given', async () => {
      mockDb.query.productionJobOperationReports.findMany.mockResolvedValue([]);
      queueSelects([{ total: 0 }], []);

      await service.getJobOperationReports(
        productionJobId,
        pageOptions,
        payload,
      );

      expect(operationAccess.assertOperationAllowed).not.toHaveBeenCalled();
    });

    it('checks the operation filter against the allowed operations', async () => {
      operationAccess.getAllowedOperationIds.mockResolvedValue(['cutting']);
      mockDb.query.productionJobOperationReports.findMany.mockResolvedValue([]);
      queueSelects([{ total: 0 }], []);

      await service.getJobOperationReports(
        productionJobId,
        { ...pageOptions, operationId },
        payload,
      );

      expect(operationAccess.assertOperationAllowed).toHaveBeenCalledWith(
        ['cutting'],
        operationId,
      );
    });

    it('stops with E279 (403) for an operation filter outside the scope before any query', async () => {
      operationAccess.assertOperationAllowed.mockImplementation(() => {
        throw forbid();
      });

      expect(
        await failureOf(
          service.getJobOperationReports(
            productionJobId,
            { ...pageOptions, operationId },
            payload,
          ),
        ),
      ).toEqual({ status: HttpStatus.FORBIDDEN, errorCode: ErrorCode.E279 });
      expect(
        mockDb.query.productionJobOperationReports.findMany,
      ).not.toHaveBeenCalled();
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('pages the reports newest first with the requested limit and offset', async () => {
      mockDb.query.productionJobOperationReports.findMany.mockResolvedValue([]);
      queueSelects([{ total: 0 }], []);

      await service.getJobOperationReports(
        productionJobId,
        { limit: 5, page: 3, order: OrderBy.ASC },
        payload,
      );

      expect(
        mockDb.query.productionJobOperationReports.findMany,
      ).toHaveBeenCalledWith(expect.objectContaining({ limit: 5, offset: 10 }));
    });

    it('flattens the report relations into the response and totals from the count query', async () => {
      mockDb.query.productionJobOperationReports.findMany.mockResolvedValue([
        storedReport(),
      ]);
      queueSelects([{ total: 7 }], []);

      const page = await service.getJobOperationReports(
        productionJobId,
        pageOptions,
        payload,
      );

      expect(page.pagination.totalRecords).toBe(7);
      expect(page.data).toHaveLength(1);
      expect(page.data[0]).toMatchObject({
        id: 'report-1',
        completedQuantityDelta: 4,
        rejectedQuantityDelta: 1,
        operation: { code: 'CUT', name: 'Cắt' },
        bomItem: { id: 'bom-item-1', code: 'P-1', name: 'Chân bàn' },
        creator: { id: 'user-1', code: 'NV01' },
        files: [],
      });
    });
  });
});
