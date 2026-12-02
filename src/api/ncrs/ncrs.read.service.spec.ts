// Nạp `ItemRefResDto` trước để tránh vòng import giữa các DTO của item.
import '../items/dto/item-ref.res.dto';
import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { EmptyFilter } from 'drizzle-orm/relations';

import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import { NcrStatus, ncrs } from '../../database/schemas';
import { AppException } from '../../exceptions/app.exception';
import { chainableMock } from '../../test-utils/chainable-mock';
import type { QueryMockArgs } from '../../test-utils/chainable-mock';
import { buildJobPlan } from '../production-jobs/production-job-snapshot.query';
import { ProductionJobsService } from '../production-jobs/production-jobs.service';
import { GetNcrsReqDto } from './dto/get-ncrs.req.dto';
import { NcrDetailResDto } from './dto/ncr-detail.res.dto';
import { NcrOperationResDto } from './dto/ncr-operation.res.dto';
import { NcrResDto } from './dto/ncr.res.dto';
import { getNcrTrace } from './ncrs.query';
import { NcrsService } from './ncrs.service';

// `ProductionJobsService` kéo theo puppeteer (chỉ có bản ESM) nên jest không nạp được.
jest.mock('../production-jobs/production-jobs.service', () => ({
  ProductionJobsService: class {},
}));
jest.mock('../production-jobs/production-job-snapshot.query', () => ({
  buildJobPlan: jest.fn(),
}));
jest.mock('./ncrs.query', () => ({
  getNcrTrace: jest.fn(),
  getNcrRequestedReinspectionQty: jest.fn(),
}));
jest.mock('../oqc/oqc.query', () => ({
  generateOqcCode: jest.fn(),
  getJobFinalOperation: jest.fn(),
}));

const ncrId = 'ncr-id';
const itemId = 'item-id';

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

const listedNcr = (overrides: Record<string, unknown> = {}) => ({
  id: ncrId,
  code: 'NCR-2026-00001',
  status: NcrStatus.OPEN,
  ngQty: 5,
  internalNote: 'must not leak',
  ...overrides,
});

describe('NcrsService reads', () => {
  let service: NcrsService;
  let findNcr: jest.Mock;
  let findNcrs: jest.Mock;
  let mockDb: {
    select: jest.Mock;
    query: { ncrs: { findFirst: jest.Mock; findMany: jest.Mock } };
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    findNcr = jest.fn();
    findNcrs = jest.fn().mockResolvedValue([]);
    mockDb = {
      select: chainableMock([{ total: 0 }]),
      query: { ncrs: { findFirst: findNcr, findMany: findNcrs } },
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        NcrsService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: ProductionJobsService, useValue: { createJobs: jest.fn() } },
      ],
    }).compile();
    service = moduleRef.get(NcrsService);
  });

  describe('getNcrs', () => {
    it('pages the list with the limit and offset of the query and reports the total', async () => {
      findNcrs.mockResolvedValue([listedNcr()]);
      mockDb.select = chainableMock([{ total: 45 }]);
      const query = Object.assign(new GetNcrsReqDto(), { limit: 20, page: 3 });

      const page = await service.getNcrs(query);

      const findArgs = (
        findNcrs.mock.calls[0] as unknown[]
      )[0] as QueryMockArgs;
      expect(findArgs.limit).toBe(20);
      expect(findArgs.offset).toBe(40);
      expect(page.pagination.totalRecords).toBe(45);
      expect(page.pagination.totalPages).toBe(3);
      expect(page.pagination.currentPage).toBe(3);
    });

    it('loads every relation the list shows and orders by newest first', async () => {
      await service.getNcrs(new GetNcrsReqDto());

      const findArgs = (
        findNcrs.mock.calls[0] as unknown[]
      )[0] as QueryMockArgs;
      expect(findArgs.with).toEqual({
        item: true,
        customer: true,
        order: true,
        productionJob: true,
        department: true,
        approverBy: true,
      });
      expect(findArgs.orderBy).toBeDefined();
    });

    it('serialises NCRs through the response DTO and drops fields it does not expose', async () => {
      findNcrs.mockResolvedValue([listedNcr()]);

      const page = await service.getNcrs(new GetNcrsReqDto());

      expect(page.data).toHaveLength(1);
      expect(page.data[0]).toBeInstanceOf(NcrResDto);
      expect(page.data[0].code).toBe('NCR-2026-00001');
      expect(page.data[0]).not.toHaveProperty('internalNote');
    });

    it('applies no filter when the query has none and one when it has any', async () => {
      await service.getNcrs(new GetNcrsReqDto());
      await service.getNcrs(
        Object.assign(new GetNcrsReqDto(), { status: NcrStatus.OPEN }),
      );

      const unfiltered = (
        findNcrs.mock.calls[0] as unknown[]
      )[0] as QueryMockArgs;
      const filtered = (
        findNcrs.mock.calls[1] as unknown[]
      )[0] as QueryMockArgs;
      const filterOf = (args: QueryMockArgs) =>
        (args.where as { RAW: (table: typeof ncrs) => unknown }).RAW(ncrs);
      expect(filterOf(unfiltered)).toBe(EmptyFilter);
      expect(filterOf(filtered)).not.toBe(EmptyFilter);
    });
  });

  describe('getNcr', () => {
    const detailRow = (overrides: Record<string, unknown> = {}) => ({
      id: ncrId,
      code: 'NCR-2026-00001',
      status: NcrStatus.APPROVED,
      itemId,
      ngQty: 5,
      reworkOperationIds: [] as string[],
      costLines: [] as Record<string, unknown>[],
      productionOrders: [],
      logs: [],
      qualityInspectionId: 'oqc-id',
      parentNcrId: 'parent-ncr-id',
      ...overrides,
    });
    const trace = {
      qualityInspection: { id: 'oqc-id', code: 'OQC-2026-00001' },
      parentNcr: { id: 'parent-ncr-id', code: 'NCR-2026-00000' },
      childNcrs: [{ id: 'child-ncr-id', code: 'NCR-2026-00002' }],
      reinspections: [{ id: 'reoqc-id', code: 'OQC-2026-00002' }],
    };

    beforeEach(() => {
      (getNcrTrace as jest.Mock).mockResolvedValue(trace);
    });

    it('rejects an unknown NCR with 404 E300 and does not read the trace', async () => {
      findNcr.mockResolvedValue(undefined);

      expect(await errorOf(service.getNcr(ncrId))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E300,
      });
      expect(getNcrTrace).not.toHaveBeenCalled();
    });

    it('sums the cost lines into totalCost', async () => {
      findNcr.mockResolvedValue(
        detailRow({
          costLines: [{ amount: 100.5 }, { amount: 49.5 }, { amount: 10 }],
        }),
      );

      const detail = await service.getNcr(ncrId);

      expect(detail).toBeInstanceOf(NcrDetailResDto);
      expect(detail.totalCost).toBe(160);
    });

    it('reports totalCost 0 for an NCR with no cost lines', async () => {
      findNcr.mockResolvedValue(detailRow());

      expect((await service.getNcr(ncrId)).totalCost).toBe(0);
    });

    it('asks for the trace of the loaded NCR and merges it into the detail', async () => {
      const ncr = detailRow();
      findNcr.mockResolvedValue(ncr);

      const detail = await service.getNcr(ncrId);

      expect(getNcrTrace).toHaveBeenCalledWith(mockDb, ncr);
      expect(detail.qualityInspection).toMatchObject({
        code: 'OQC-2026-00001',
      });
      expect(detail.parentNcr).toMatchObject({ code: 'NCR-2026-00000' });
      expect(detail.childNcrs).toHaveLength(1);
      expect(detail.reinspections).toHaveLength(1);
    });

    it('loads cost lines by sort order, logs newest first, and the item image', async () => {
      findNcr.mockResolvedValue(detailRow());

      await service.getNcr(ncrId);

      const findArgs = (findNcr.mock.calls[0] as unknown[])[0] as {
        with: Record<string, unknown>;
      };
      expect(findArgs.with).toMatchObject({
        item: { with: { imageFile: true } },
        costLines: { orderBy: expect.anything() as unknown },
        productionOrders: true,
        logs: {
          with: { performerBy: true },
          orderBy: expect.anything() as unknown,
        },
      });
    });
  });

  describe('getNcrOperations', () => {
    it('rejects an unknown NCR with 404 E300 and builds no plan', async () => {
      findNcr.mockResolvedValue(undefined);

      expect(await errorOf(service.getNcrOperations(ncrId))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E300,
      });
      expect(buildJobPlan).not.toHaveBeenCalled();
    });

    it('plans a hypothetical one-unit job of the NCR item, without any write', async () => {
      findNcr.mockResolvedValue({ id: ncrId, itemId });
      (buildJobPlan as jest.Mock).mockResolvedValue({ operations: [] });

      await service.getNcrOperations(ncrId);

      const [dbArg, jobArg] = (buildJobPlan as jest.Mock).mock
        .calls[0] as unknown[];
      expect(dbArg).toBe(mockDb);
      expect(jobArg).toMatchObject({ itemId, quantity: 1 });
      expect(typeof (jobArg as { id: string }).id).toBe('string');
    });

    it('lists each master operation once even when several BOM nodes use it', async () => {
      findNcr.mockResolvedValue({ id: ncrId, itemId });
      (buildJobPlan as jest.Mock).mockResolvedValue({
        operations: [
          { operationId: 'op-cut', code: 'CUT', name: 'Cắt', bomNode: 'a' },
          { operationId: 'op-weld', code: 'WELD', name: 'Hàn', bomNode: 'a' },
          { operationId: 'op-cut', code: 'CUT', name: 'Cắt', bomNode: 'b' },
        ],
      });

      const operations = await service.getNcrOperations(ncrId);

      expect(operations.map((operation) => operation.operationId)).toEqual([
        'op-cut',
        'op-weld',
      ]);
      expect(operations[0]).toBeInstanceOf(NcrOperationResDto);
      expect(operations[0]).toEqual({
        operationId: 'op-cut',
        code: 'CUT',
        name: 'Cắt',
      });
    });

    it('returns an empty list for a product that has no BOM', async () => {
      findNcr.mockResolvedValue({ id: ncrId, itemId });
      (buildJobPlan as jest.Mock).mockResolvedValue({ operations: [] });

      expect(await service.getNcrOperations(ncrId)).toEqual([]);
    });
  });
});
