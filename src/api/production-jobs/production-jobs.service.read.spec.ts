import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { OrderBy } from '../../constants/app.constant.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  productionJobNotes,
  ProductionJobLogAction,
  ProductionJobStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainableMock } from '../../test-utils/chainable-mock.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { getOqcRequestableQuantity } from '../oqc/oqc.query.js';
import { PurchaseRequestsService } from '../purchase-requests/purchase-requests.service.js';
import { UsersService } from '../users/users.service.js';
import { ProductionJobsService } from './production-jobs.service.js';

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));
vi.mock('../purchase-requests/purchase-requests.service.js', () => ({
  PurchaseRequestsService: class {},
}));
vi.mock('../users/users.service.js', () => ({ UsersService: class {} }));
vi.mock('../oqc/oqc.query.js', () => ({ getOqcRequestableQuantity: vi.fn() }));
vi.mock('../inventory/available-quantity.query.js', () => ({
  availableQuantityByItemSubquery: vi.fn(() => ({
    itemId: 'available.itemId',
    availableQuantity: 'available.availableQuantity',
  })),
  getAvailableQuantities: vi.fn(),
}));
vi.mock('../inventory/inventory.query.js', () => ({
  balanceByItemSubquery: vi.fn(() => ({
    itemId: 'balance.itemId',
    onHand: 'balance.onHand',
  })),
}));
vi.mock('../inventory-requisitions/inventory-requisitions.query.js', () => ({
  issuedQuantityByJobItemSubquery: vi.fn(() => ({
    productionJobId: 'issued.productionJobId',
    itemId: 'issued.itemId',
    issuedQuantity: 'issued.issuedQuantity',
  })),
}));
vi.mock('./production-job-snapshot.query.js', () => ({
  createJobSnapshot: vi.fn(),
  clearJobSnapshot: vi.fn(),
}));

const jobId = 'job-id';
const pageOptions = { page: 2, limit: 5, order: OrderBy.ASC };

type RecordedCall = { method: string; args: unknown[] };

// Giống `chainable`, nhưng ghi lại từng lời gọi để kiểm `limit`/`offset` được truyền xuống.
function recordingSelect(result: unknown, calls: RecordedCall[]): Mock {
  const build = (): unknown =>
    new Proxy(
      {},
      {
        get(_target, method: string) {
          if (method === 'then') {
            return (resolve: (value: unknown) => void) => resolve(result);
          }
          return (...args: unknown[]) => {
            calls.push({ method, args });
            return build();
          };
        },
      },
    );
  return vi.fn(build);
}

const errorOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    const exception = error as AppException;
    return {
      status: exception.getStatus(),
      errorCode: (exception.getResponse() as { errorCode?: string }).errorCode,
    };
  }
  throw new Error('expected the call to throw');
};

describe('ProductionJobsService reads', () => {
  let service: ProductionJobsService;
  let mockDb: {
    select: Mock;
    insert: Mock;
    query: {
      productionJobs: { findFirst: Mock };
      productionJobNotes: { findMany: Mock };
      productionJobLogs: { findMany: Mock };
      itemFiles: { findMany: Mock };
    };
  };
  let insertValues: Mock;

  beforeEach(async () => {
    vi.clearAllMocks();
    insertValues = vi.fn();
    mockDb = {
      select: chainableMock([]),
      insert: vi.fn(() => ({ values: insertValues })),
      query: {
        productionJobs: { findFirst: vi.fn() },
        productionJobNotes: { findMany: vi.fn().mockResolvedValue([]) },
        productionJobLogs: { findMany: vi.fn().mockResolvedValue([]) },
        itemFiles: { findMany: vi.fn().mockResolvedValue([]) },
      },
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProductionJobsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: PurchaseRequestsService, useValue: {} },
        { provide: UsersService, useValue: {} },
        { provide: PdfRendererService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(ProductionJobsService);
  });

  const existingJob = () =>
    mockDb.query.productionJobs.findFirst.mockResolvedValue({
      id: jobId,
      status: ProductionJobStatus.PENDING,
      quantity: 10,
      itemId: 'finished-good-id',
      productionOrderId: 'production-order-id',
    });
  const missingJob = () =>
    mockDb.query.productionJobs.findFirst.mockResolvedValue(undefined);

  describe('getProductionJobs', () => {
    const jobRow = {
      id: jobId,
      code: '26-00011-001',
      orderCode: 'SO001',
      buyerPoNo: 'PO-1',
      item: { id: 'item-id', code: 'FG-1', name: 'Bàn', revision: 'B' },
      revision: 'B',
      partner: null,
      imageFile: null,
      quantity: 10,
      orderDate: new Date('2026-11-01T00:00:00Z'),
      dueDate: new Date('2026-12-01T00:00:00Z'),
      status: ProductionJobStatus.PENDING,
      ncrAction: null,
    };

    it('returns the page with the total and the page options', async () => {
      const calls: RecordedCall[] = [];
      mockDb.select = vi
        .fn()
        .mockReturnValueOnce(recordingSelect([jobRow], calls)())
        .mockReturnValueOnce(recordingSelect([{ total: 12 }], calls)());

      const page = await service.getProductionJobs({
        ...pageOptions,
      });

      expect(mockDb.select).toHaveBeenCalledTimes(2);
      expect(page.data).toHaveLength(1);
      expect(page.data[0]).toEqual(
        expect.objectContaining({
          id: jobId,
          code: '26-00011-001',
          orderCode: 'SO001',
          quantity: 10,
          status: ProductionJobStatus.PENDING,
          ncrAction: null,
        }),
      );
      expect(page.pagination).toEqual(
        expect.objectContaining({
          totalRecords: 12,
          totalPages: 3,
          currentPage: 2,
          limit: 5,
        }),
      );
      expect(calls).toEqual(
        expect.arrayContaining([
          { method: 'limit', args: [5] },
          { method: 'offset', args: [5] },
        ]),
      );
    });
  });

  describe('getProductionJobStats', () => {
    it('returns the count of every status', async () => {
      mockDb.select = chainableMock([
        {
          total: 9,
          pending: 1,
          inProgress: 2,
          suspended: 0,
          waitingQc: 3,
          waitingDelivery: 1,
          completed: 2,
        },
      ]);

      await expect(service.getProductionJobStats({})).resolves.toEqual({
        total: 9,
        pending: 1,
        inProgress: 2,
        suspended: 0,
        waitingQc: 3,
        waitingDelivery: 1,
        completed: 2,
      });
    });
  });

  describe('getProductionJob', () => {
    const detailRow = {
      id: jobId,
      code: '26-00011-001',
      itemId: 'finished-good-id',
      quantity: 10,
      status: ProductionJobStatus.PENDING,
    };

    it('rejects an unknown job with E082 404 and reads no files or OQC quantity', async () => {
      mockDb.select = chainableMock([]);

      await expect(errorOf(service.getProductionJob(jobId))).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E082,
      });
      expect(getOqcRequestableQuantity).not.toHaveBeenCalled();
      expect(mockDb.query.itemFiles.findMany).not.toHaveBeenCalled();
    });

    it('reads the OQC requestable quantity of this job and the files of its item', async () => {
      mockDb.select = chainableMock([detailRow]);
      (getOqcRequestableQuantity as Mock).mockResolvedValue(4);

      const record = await service.getProductionJobRecord(jobId);

      expect(getOqcRequestableQuantity).toHaveBeenCalledWith(mockDb, jobId);
      expect(mockDb.query.itemFiles.findMany).toHaveBeenCalledTimes(1);
      expect(record).toEqual({
        ...detailRow,
        oqcRequestableQuantity: 4,
        productFiles: [],
      });
    });
  });

  describe('getProductionJobBom', () => {
    const bomRow = (
      requiredQty: number,
      issuedQuantity: number,
      usages: unknown[] = [],
    ) => ({
      id: 'issue-id',
      item: { code: 'M-1', name: 'Gỗ' },
      unit: { code: 'm', name: 'Mét' },
      imageFile: null,
      onHand: 20,
      availableQuantity: -2,
      requiredQty,
      issuedQuantity,
      usages,
    });
    const queueBom = (
      bomRows: unknown[],
      total: number,
      calls: RecordedCall[] = [],
    ) => {
      mockDb.select = vi
        .fn()
        .mockReturnValueOnce(recordingSelect(bomRows, calls)())
        .mockReturnValueOnce(recordingSelect([{ total }], calls)());
    };

    it('rejects an unknown job with E082 404 before querying the lines', async () => {
      missingJob();

      await expect(
        errorOf(service.getProductionJobBom(jobId, pageOptions as never)),
      ).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E082,
      });
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it.each([
      [10, 4, 6],
      [10, 10, 0],
      [10, 12.5, 0],
      [3, 0, 3],
    ])(
      'required %s and issued %s leave %s to issue',
      async (requiredQty, issuedQuantity, remainingQuantity) => {
        existingJob();
        queueBom([bomRow(requiredQty, issuedQuantity)], 1);

        const page = await service.getProductionJobBom(jobId, pageOptions);

        expect(page.data[0]).toEqual(
          expect.objectContaining({
            requiredQty,
            issuedQuantity,
            remainingQuantity,
            onHand: 20,
            availableQuantity: -2,
          }),
        );
      },
    );

    it('lists where each supply is used, and nothing for a supply added on the job', async () => {
      existingJob();
      const usage = {
        id: 'node-id',
        productCode: 'TC-1',
        productRevision: 'R01',
        operationName: 'GCN',
        plannedQuantity: '100.000000',
        suppliedBy: 'PARTNER',
      };
      queueBom([bomRow(100, 0, [usage]), bomRow(5, 0)], 2);

      const page = await service.getProductionJobBom(jobId, pageOptions);

      expect(page.data.map((line) => line.usages)).toEqual([
        [{ ...usage, plannedQuantity: 100 }],
        [],
      ]);
    });

    it('pages the lines and reports the total of the filtered lines', async () => {
      existingJob();
      const calls: RecordedCall[] = [];
      queueBom([bomRow(10, 0)], 11, calls);

      const page = await service.getProductionJobBom(jobId, {
        ...pageOptions,
        q: 'gỗ',
      });

      expect(page.pagination.totalRecords).toBe(11);
      expect(page.pagination.totalPages).toBe(3);
      expect(calls).toEqual(
        expect.arrayContaining([
          { method: 'limit', args: [5] },
          { method: 'offset', args: [5] },
        ]),
      );
    });
  });

  describe('getProductionJobNotes and getProductionJobLogs', () => {
    it.each([
      ['getProductionJobNotes', 'productionJobNotes'],
      ['getProductionJobLogs', 'productionJobLogs'],
    ] as const)(
      '%s rejects an unknown job with E082 404',
      async (handler, table) => {
        missingJob();

        await expect(
          errorOf(service[handler](jobId, pageOptions as never)),
        ).resolves.toEqual({
          status: HttpStatus.NOT_FOUND,
          errorCode: ErrorCode.E082,
        });
        expect(mockDb.query[table].findMany).not.toHaveBeenCalled();
      },
    );

    it('pages the notes and returns the total', async () => {
      existingJob();
      mockDb.select = chainableMock([{ total: 7 }]);
      mockDb.query.productionJobNotes.findMany.mockResolvedValue([
        {
          id: 'note-id',
          content: 'Chờ vật tư',
          creatorBy: null,
          createdAt: new Date('2026-12-01T01:00:00Z'),
        },
      ]);

      const page = await service.getProductionJobNotes(jobId, pageOptions);

      const query = (
        mockDb.query.productionJobNotes.findMany.mock.calls[0] as unknown[]
      )[0] as { limit: number; offset: number };
      expect(query.limit).toBe(5);
      expect(query.offset).toBe(5);
      expect(page.data[0]).toEqual(
        expect.objectContaining({ id: 'note-id', content: 'Chờ vật tư' }),
      );
      expect(page.pagination.totalRecords).toBe(7);
    });

    it('pages the logs and returns the total', async () => {
      existingJob();
      mockDb.select = chainableMock([{ total: 3 }]);
      mockDb.query.productionJobLogs.findMany.mockResolvedValue([
        {
          id: 'log-id',
          action: ProductionJobLogAction.STARTED,
          content: 'Xác nhận kế hoạch',
          performerBy: null,
          createdAt: new Date('2026-12-01T01:00:00Z'),
        },
      ]);

      const page = await service.getProductionJobLogs(jobId, pageOptions);

      const query = (
        mockDb.query.productionJobLogs.findMany.mock.calls[0] as unknown[]
      )[0] as { limit: number; offset: number };
      expect(query.limit).toBe(5);
      expect(query.offset).toBe(5);
      expect(page.data[0]).toEqual(
        expect.objectContaining({
          action: ProductionJobLogAction.STARTED,
          content: 'Xác nhận kế hoạch',
        }),
      );
      expect(page.pagination.totalRecords).toBe(3);
    });
  });

  describe('createProductionJobNote', () => {
    it('rejects an unknown job with E082 404 and inserts nothing', async () => {
      missingJob();

      await expect(
        errorOf(
          service.createProductionJobNote(
            jobId,
            { content: 'Ghi chú' },
            'writer-user-id',
          ),
        ),
      ).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E082,
      });
      expect(mockDb.insert).not.toHaveBeenCalled();
    });

    it.each([
      ProductionJobStatus.PENDING,
      ProductionJobStatus.IN_PROGRESS,
      ProductionJobStatus.COMPLETED,
    ])('stores the note of the caller on a %s job', async (status) => {
      mockDb.query.productionJobs.findFirst.mockResolvedValue({
        id: jobId,
        status,
      });

      await service.createProductionJobNote(
        jobId,
        { content: 'Ghi chú' },
        'writer-user-id',
      );

      expect(mockDb.insert).toHaveBeenCalledWith(productionJobNotes);
      expect(insertValues).toHaveBeenCalledWith({
        productionJobId: jobId,
        content: 'Ghi chú',
        createdBy: 'writer-user-id',
      });
    });
  });
});
