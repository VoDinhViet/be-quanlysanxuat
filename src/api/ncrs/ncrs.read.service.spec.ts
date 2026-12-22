import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { EmptyFilter } from 'drizzle-orm/relations';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  NcrCostKind,
  NcrOriginType,
  NcrStatus,
  NcrType,
  QualityInspectionDecision,
  QualityInspectionStatus,
  ncrs,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainableMock } from '../../test-utils/chainable-mock.js';
import type { QueryMockArgs } from '../../test-utils/chainable-mock.js';
import { buildJobPlan } from '../production-jobs/production-job-snapshot.query.js';
import { FilesService } from '../files/files.service.js';
import { ProductionJobsService } from '../production-jobs/production-jobs.service.js';
import { OrderBy } from '../../constants/app.constant.js';
import type { GetNcrsReq } from './schemas/get-ncrs.req.schema.js';
import { getNcrTrace } from './ncrs.query.js';
import { NcrsService } from './ncrs.service.js';

// `ProductionJobsService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../production-jobs/production-jobs.service.js', () => ({
  ProductionJobsService: class {},
}));
vi.mock('../production-jobs/production-job-snapshot.query.js', () => ({
  buildJobPlan: vi.fn(),
}));
vi.mock('./ncrs.query.js', () => ({
  getNcrTrace: vi.fn(),
  getNcrRequestedReinspectionQty: vi.fn(),
}));
vi.mock('../oqc/oqc.query.js', () => ({
  generateOqcCode: vi.fn(),
  getJobFinalOperation: vi.fn(),
}));

const emptyQuery: GetNcrsReq = { limit: 10, page: 1, order: OrderBy.ASC };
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

// Dòng NCR đủ field: schema response bắt buộc đủ, thiếu field là lỗi 500.
const listedNcr = (overrides: Record<string, unknown> = {}) => ({
  id: ncrId,
  code: 'NCR-2026-00001',
  type: NcrType.INTERNAL,
  originType: NcrOriginType.MANUAL,
  status: NcrStatus.OPEN,
  item: { id: itemId, code: 'TP-1', revision: 'R01', name: 'Khung máy' },
  partner: null,
  order: null,
  productionJob: null,
  productionJobOperation: null,
  department: null,
  ngQty: 5,
  reworkQty: 0,
  remakeQty: 0,
  specialAcceptQty: 0,
  returnedQty: 0,
  defectDescription: null,
  rootCause: null,
  correctiveAction: null,
  preventiveAction: null,
  rejectionReason: null,
  approvedAt: null,
  approverBy: null,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  internalNote: 'must not leak',
  ...overrides,
});

const costLine = (amount: number) => ({
  id: `cost-line-${amount}`,
  kind: NcrCostKind.MATERIAL,
  description: 'Vật tư',
  itemId: null,
  quantity: 1,
  unitPrice: amount,
  amount,
  isSuggested: false,
});

describe('NcrsService reads', () => {
  let service: NcrsService;
  let findNcr: Mock;
  let findNcrs: Mock;
  let mockDb: {
    select: Mock;
    query: { ncrs: { findFirst: Mock; findMany: Mock } };
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    findNcr = vi.fn();
    findNcrs = vi.fn().mockResolvedValue([]);
    mockDb = {
      select: chainableMock([{ total: 0 }]),
      query: { ncrs: { findFirst: findNcr, findMany: findNcrs } },
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        NcrsService,
        { provide: FilesService, useValue: {} },
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: ProductionJobsService, useValue: { createJobs: vi.fn() } },
      ],
    }).compile();
    service = moduleRef.get(NcrsService);
  });

  describe('getNcrs', () => {
    it('pages the list with the limit and offset of the query and reports the total', async () => {
      findNcrs.mockResolvedValue([listedNcr()]);
      mockDb.select = chainableMock([{ total: 45 }]);
      const query: GetNcrsReq = { limit: 20, page: 3, order: OrderBy.ASC };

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
      await service.getNcrs(emptyQuery);

      const findArgs = (
        findNcrs.mock.calls[0] as unknown[]
      )[0] as QueryMockArgs;
      expect(findArgs.with).toEqual({
        item: true,
        partner: true,
        order: true,
        productionJob: true,
        productionJobOperation: true,
        department: true,
        approverBy: true,
      });
      expect(findArgs.orderBy).toBeDefined();
    });

    it('serialises NCRs through the response DTO and drops fields it does not expose', async () => {
      findNcrs.mockResolvedValue([listedNcr()]);

      const page = await service.getNcrs(emptyQuery);

      expect(page.data).toHaveLength(1);
      expect(page.data[0].code).toBe('NCR-2026-00001');
      expect(page.data[0]).not.toHaveProperty('internalNote');
    });

    it('applies no filter when the query has none and one when it has any', async () => {
      await service.getNcrs(emptyQuery);
      await service.getNcrs({ ...emptyQuery, status: NcrStatus.OPEN });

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
      ...listedNcr({ status: NcrStatus.APPROVED }),
      itemId,
      reworkOperationIds: [] as string[],
      costLines: [] as Record<string, unknown>[],
      productionOrders: [],
      logs: [],
      files: [],
      qualityInspectionId: 'oqc-id',
      parentNcrId: 'parent-ncr-id',
      ...overrides,
    });
    const oqcRef = (id: string, code: string) => ({
      id,
      code,
      status: QualityInspectionStatus.COMPLETED,
      result: QualityInspectionDecision.PASS,
      quantity: 5,
    });
    const ncrRef = (id: string, code: string) => ({
      id,
      code,
      status: NcrStatus.OPEN,
    });
    const trace = {
      qualityInspection: oqcRef('oqc-id', 'OQC-2026-00001'),
      parentNcr: ncrRef('parent-ncr-id', 'NCR-2026-00000'),
      childNcrs: [ncrRef('child-ncr-id', 'NCR-2026-00002')],
      reinspections: [oqcRef('reoqc-id', 'OQC-2026-00002')],
    };

    beforeEach(() => {
      (getNcrTrace as Mock).mockResolvedValue(trace);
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
          costLines: [costLine(100.5), costLine(49.5), costLine(10)],
        }),
      );

      const detail = await service.getNcr(ncrId);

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
      (buildJobPlan as Mock).mockResolvedValue({ operations: [] });

      await service.getNcrOperations(ncrId);

      const [dbArg, jobArg] = (buildJobPlan as Mock).mock.calls[0] as unknown[];
      expect(dbArg).toBe(mockDb);
      expect(jobArg).toMatchObject({ itemId, quantity: 1 });
      expect(typeof (jobArg as { id: string }).id).toBe('string');
    });

    it('lists each master operation once even when several BOM nodes use it', async () => {
      findNcr.mockResolvedValue({ id: ncrId, itemId });
      (buildJobPlan as Mock).mockResolvedValue({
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
      expect(operations[0]).toEqual({
        operationId: 'op-cut',
        code: 'CUT',
        name: 'Cắt',
      });
    });

    it('returns an empty list for a product that has no BOM', async () => {
      findNcr.mockResolvedValue({ id: ncrId, itemId });
      (buildJobPlan as Mock).mockResolvedValue({ operations: [] });

      expect(await service.getNcrOperations(ncrId)).toEqual([]);
    });
  });
});
