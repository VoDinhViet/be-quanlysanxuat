// Nạp `ItemRefResDto` trước để tránh vòng import giữa các DTO của item.
import '../items/dto/item-ref.res.dto.js';
import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  ncrLogs,
  NcrLogAction,
  ncrs,
  NcrStatus,
  ProductionOrderLogAction,
  productionOrderLogs,
  ProductionOrderNcrAction,
  productionOrders,
  ProductionOrderSourceType,
  ProductionOrderStatus,
  QualityInspectionStatus,
  QualityInspectionType,
  qualityInspections,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { generateOqcCode, getJobFinalOperation } from '../oqc/oqc.query.js';
import { FilesService } from '../files/files.service.js';
import { ProductionJobsService } from '../production-jobs/production-jobs.service.js';
import { getNcrRequestedReinspectionQty } from './ncrs.query.js';
import { NcrsService } from './ncrs.service.js';

// `ProductionJobsService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../production-jobs/production-jobs.service.js', () => ({
  ProductionJobsService: class {},
}));
vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));
vi.mock('../oqc/oqc.query.js', () => ({
  generateOqcCode: vi.fn(),
  getJobFinalOperation: vi.fn(),
}));
vi.mock('./ncrs.query.js', () => ({
  getNcrTrace: vi.fn(),
  getNcrRequestedReinspectionQty: vi.fn(),
}));

const ncrId = 'ncr-id';
const userId = 'user-id';
const itemId = 'item-id';
const orderId = 'order-id';
const jobId = 'job-id';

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

const ncrRow = (overrides: Record<string, unknown> = {}) => ({
  id: ncrId,
  code: 'NCR-2026-00001',
  status: NcrStatus.APPROVED,
  itemId,
  orderId: orderId as string | null,
  productionJobId: jobId as string | null,
  ngQty: 10,
  reworkQty: 6,
  remakeQty: 4,
  reworkOperationIds: ['op-weld'] as string[],
  ...overrides,
});

const statusesExcept = (...allowed: NcrStatus[]) =>
  Object.values(NcrStatus).filter((status) => !allowed.includes(status));

describe('NcrsService secondary production order and re-OQC', () => {
  let service: NcrsService;
  let findNcr: Mock;
  let txSelectResults: unknown[][];
  let createJobs: Mock;
  let inserts: { table: unknown; values: Record<string, unknown> }[];
  let updates: { table: unknown; set: Record<string, unknown> }[];
  let tx: { select: Mock; insert: Mock; update: Mock };
  let mockDb: { transaction: Mock; query: unknown };

  const insertedInto = (table: unknown) =>
    inserts
      .filter((insert) => insert.table === table)
      .map((insert) => insert.values);
  const ncrUpdates = () =>
    updates.filter((update) => update.table === ncrs).map((u) => u.set);

  beforeEach(async () => {
    vi.clearAllMocks();
    inserts = [];
    updates = [];
    findNcr = vi.fn();
    // Thứ tự `tx.select`: khoá dòng NCR, rồi (chỉ ở `createProductionOrder`) kiểm LSX trùng.
    txSelectResults = [];
    createJobs = vi.fn().mockResolvedValue(undefined);
    tx = {
      select: vi.fn(() => chainable(txSelectResults.shift() ?? []) as unknown),
      insert: vi.fn((table: unknown) => ({
        values: vi.fn((values: Record<string, unknown>) => {
          inserts.push({ table, values });
          return chainable([{ id: 'new-production-order-id' }]) as unknown;
        }),
      })),
      update: vi.fn((table: unknown) => ({
        set: vi.fn((set: Record<string, unknown>) => {
          updates.push({ table, set });
          return chainable([{ id: ncrId }]) as unknown;
        }),
      })),
    };
    mockDb = {
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
      query: {
        ncrs: { findFirst: findNcr },
      },
    };
    (generateDocumentCode as Mock).mockResolvedValue('LSX-2026-00042');
    (generateOqcCode as Mock).mockResolvedValue('OQC-2026-00007');
    (getNcrRequestedReinspectionQty as Mock).mockResolvedValue(0);
    (getJobFinalOperation as Mock).mockResolvedValue({
      operationId: 'final-operation-id',
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        NcrsService,
        { provide: FilesService, useValue: {} },
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: ProductionJobsService, useValue: { createJobs } },
      ],
    }).compile();
    service = moduleRef.get(NcrsService);
  });

  describe('createProductionOrder', () => {
    const create = (action: ProductionOrderNcrAction) =>
      service.createProductionOrder(ncrId, { action }, userId);

    it('rejects an unknown NCR with 404 E300', async () => {
      findNcr.mockResolvedValue(undefined);

      expect(await errorOf(create(ProductionOrderNcrAction.REWORK))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E300,
      });
    });

    it.each(statusesExcept(NcrStatus.APPROVED, NcrStatus.IN_PROGRESS))(
      'rejects an NCR in %s with 409 E301 and creates nothing',
      async (status) => {
        findNcr.mockResolvedValue(ncrRow({ status }));

        expect(await errorOf(create(ProductionOrderNcrAction.REWORK))).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E301,
        });
        expect(mockDb.transaction).not.toHaveBeenCalled();
        expect(createJobs).not.toHaveBeenCalled();
      },
    );

    it('rejects an NCR with no rework or remake quantity with 400 E307', async () => {
      findNcr.mockResolvedValue(ncrRow({ reworkQty: 0, remakeQty: 0 }));

      expect(await errorOf(create(ProductionOrderNcrAction.REWORK))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E307,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects an NCR without a sales order with 400 E305', async () => {
      findNcr.mockResolvedValue(ncrRow({ orderId: null }));

      expect(await errorOf(create(ProductionOrderNcrAction.REWORK))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E305,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects REWORK when only remake quantity exists with 400 E307', async () => {
      findNcr.mockResolvedValue(ncrRow({ reworkQty: 0, remakeQty: 5 }));

      expect(await errorOf(create(ProductionOrderNcrAction.REWORK))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E307,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects REMAKE when only rework quantity exists with 400 E307', async () => {
      findNcr.mockResolvedValue(ncrRow({ reworkQty: 5, remakeQty: 0 }));

      expect(await errorOf(create(ProductionOrderNcrAction.REMAKE))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E307,
      });
    });

    it('reports the missing order before the missing quantity of the chosen action', async () => {
      findNcr.mockResolvedValue(
        ncrRow({ orderId: null, reworkQty: 0, remakeQty: 5 }),
      );

      expect(await errorOf(create(ProductionOrderNcrAction.REWORK))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E305,
      });
    });

    it('rejects a second production order for the same action with 409 E306 and creates nothing', async () => {
      findNcr.mockResolvedValue(ncrRow({ status: NcrStatus.IN_PROGRESS }));
      txSelectResults = [[{ id: ncrId }], [{ id: 'existing-order-id' }]];

      expect(await errorOf(create(ProductionOrderNcrAction.REWORK))).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E306,
      });
      expect(createJobs).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('rolls back with 409 E301 when the NCR left the allowed statuses before the write', async () => {
      findNcr.mockResolvedValue(ncrRow());
      tx.update.mockReturnValue({
        set: vi.fn(() => chainable([]) as unknown),
      });

      expect(await errorOf(create(ProductionOrderNcrAction.REWORK))).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E301,
      });
    });

    it('locks the NCR row before it looks for an existing production order', async () => {
      findNcr.mockResolvedValue(ncrRow());

      await create(ProductionOrderNcrAction.REWORK);

      expect(tx.select).toHaveBeenCalledTimes(2);
      expect(tx.select.mock.invocationCallOrder[0]).toBeLessThan(
        tx.insert.mock.invocationCallOrder[0],
      );
    });

    it('builds an approved NCR-sourced production order and a rework job on the chosen operations only', async () => {
      findNcr.mockResolvedValue(ncrRow());

      await create(ProductionOrderNcrAction.REWORK);

      expect(generateDocumentCode).toHaveBeenCalledWith(
        tx,
        DocumentType.PRODUCTION_ORDER,
      );
      expect(insertedInto(productionOrders)).toEqual([
        {
          code: 'LSX-2026-00042',
          orderId,
          sourceType: ProductionOrderSourceType.NCR,
          ncrId,
          ncrAction: ProductionOrderNcrAction.REWORK,
          status: ProductionOrderStatus.APPROVED,
          approvedBy: userId,
          approvedAt: expect.any(Date) as unknown,
          createdBy: userId,
        },
      ]);
      expect(createJobs).toHaveBeenCalledWith(
        tx,
        { id: 'new-production-order-id', code: 'LSX-2026-00042' },
        new Map([[itemId, 6]]),
        userId,
        { operationIds: ['op-weld'] },
      );
    });

    it('builds a remake job for the remake quantity with no operation restriction', async () => {
      findNcr.mockResolvedValue(ncrRow());

      await create(ProductionOrderNcrAction.REMAKE);

      expect(insertedInto(productionOrders)[0]).toMatchObject({
        ncrAction: ProductionOrderNcrAction.REMAKE,
      });
      expect(createJobs).toHaveBeenCalledWith(
        tx,
        { id: 'new-production-order-id', code: 'LSX-2026-00042' },
        new Map([[itemId, 4]]),
        userId,
        undefined,
      );
    });

    it('logs the production order, moves the NCR to IN_PROGRESS and logs it on the NCR', async () => {
      findNcr.mockResolvedValue(ncrRow());

      await create(ProductionOrderNcrAction.REWORK);

      expect(insertedInto(productionOrderLogs)).toEqual([
        {
          productionOrderId: 'new-production-order-id',
          action: ProductionOrderLogAction.CREATED,
          content: 'Tạo LSX phụ từ NCR-2026-00001',
          performedBy: userId,
        },
      ]);
      expect(ncrUpdates()).toEqual([{ status: NcrStatus.IN_PROGRESS }]);
      expect(insertedInto(ncrLogs)).toEqual([
        {
          ncrId,
          action: NcrLogAction.PRODUCTION_ORDER_CREATED,
          content: 'Tạo LSX LSX-2026-00042 (sửa chữa, SL 6)',
          performedBy: userId,
        },
      ]);
    });

    it('describes a remake order as làm mới in the NCR log', async () => {
      findNcr.mockResolvedValue(ncrRow());

      await create(ProductionOrderNcrAction.REMAKE);

      expect(insertedInto(ncrLogs)[0].content).toBe(
        'Tạo LSX LSX-2026-00042 (làm mới, SL 4)',
      );
    });

    it('lets an NCR already IN_PROGRESS open the second production order', async () => {
      findNcr.mockResolvedValue(ncrRow({ status: NcrStatus.IN_PROGRESS }));

      await create(ProductionOrderNcrAction.REMAKE);

      expect(createJobs).toHaveBeenCalledTimes(1);
      expect(ncrUpdates()).toEqual([{ status: NcrStatus.IN_PROGRESS }]);
    });

    it('creates the jobs after the production order row, inside the same transaction', async () => {
      findNcr.mockResolvedValue(ncrRow());

      await create(ProductionOrderNcrAction.REWORK);

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      expect(tx.insert.mock.invocationCallOrder[0]).toBeLessThan(
        createJobs.mock.invocationCallOrder[0],
      );
      expect(createJobs.mock.invocationCallOrder[0]).toBeLessThan(
        tx.update.mock.invocationCallOrder[0],
      );
    });
  });

  describe('requestOqc', () => {
    const request = (quantity?: number) =>
      service.requestOqc(ncrId, { quantity }, userId);

    it('rejects an unknown NCR with 404 E300', async () => {
      findNcr.mockResolvedValue(undefined);

      expect(await errorOf(request())).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E300,
      });
    });

    it.each(statusesExcept(NcrStatus.APPROVED, NcrStatus.PENDING_QC))(
      'rejects an NCR in %s with 409 E301 and creates no inspection',
      async (status) => {
        findNcr.mockResolvedValue(ncrRow({ status }));

        expect(await errorOf(request())).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E301,
        });
        expect(mockDb.transaction).not.toHaveBeenCalled();
        expect(getNcrRequestedReinspectionQty).not.toHaveBeenCalled();
      },
    );

    it('rejects an NCR with nothing to process with 400 E307', async () => {
      findNcr.mockResolvedValue(ncrRow({ reworkQty: 0, remakeQty: 0 }));

      expect(await errorOf(request())).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E307,
      });
    });

    it('rejects an NCR without a production job with 400 E311', async () => {
      findNcr.mockResolvedValue(ncrRow({ productionJobId: null }));

      expect(await errorOf(request())).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E311,
      });
      expect(getNcrRequestedReinspectionQty).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a quantity above the processing quantity left after earlier requests with 400 E308', async () => {
      findNcr.mockResolvedValue(ncrRow({ reworkQty: 6, remakeQty: 4 }));
      (getNcrRequestedReinspectionQty as Mock).mockResolvedValue(7);

      expect(await errorOf(request(4))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E308,
      });
      expect(tx.insert).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('rolls back with 409 E301 when the NCR left the allowed statuses before the write', async () => {
      findNcr.mockResolvedValue(ncrRow());
      tx.update.mockReturnValue({
        set: vi.fn(() => chainable([]) as unknown),
      });

      expect(await errorOf(request(5))).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E301,
      });
    });

    it('reads the quantity already requested through the transaction after locking the NCR', async () => {
      findNcr.mockResolvedValue(ncrRow());

      await request(5);

      expect(tx.select).toHaveBeenCalledTimes(1);
      expect(tx.select.mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(getNcrRequestedReinspectionQty).mock.invocationCallOrder[0],
      );
    });

    it('rejects a zero or negative quantity with 400 E308', async () => {
      findNcr.mockResolvedValue(ncrRow());

      expect(await errorOf(request(0))).toMatchObject({
        errorCode: ErrorCode.E308,
      });
      expect(await errorOf(request(-1))).toMatchObject({
        errorCode: ErrorCode.E308,
      });
    });

    it('rejects a default request when everything was already requested with 400 E308', async () => {
      findNcr.mockResolvedValue(ncrRow({ reworkQty: 6, remakeQty: 4 }));
      (getNcrRequestedReinspectionQty as Mock).mockResolvedValue(10);

      expect(await errorOf(request())).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E308,
      });
    });

    it.each([undefined, null])(
      'rejects a job whose final operation is missing (%s) with 400 E213',
      async (finalOperation) => {
        findNcr.mockResolvedValue(ncrRow());
        (getJobFinalOperation as Mock).mockResolvedValue(finalOperation);

        expect(await errorOf(request())).toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E213,
        });
        expect(mockDb.transaction).not.toHaveBeenCalled();
      },
    );

    it('rejects a job whose final operation has no valid operation row with 400 E213', async () => {
      findNcr.mockResolvedValue(ncrRow());
      (getJobFinalOperation as Mock).mockResolvedValue({
        operationId: null,
      });

      expect(await errorOf(request())).toMatchObject({
        errorCode: ErrorCode.E213,
      });
    });

    it('defaults the quantity to the processing quantity not yet requested', async () => {
      findNcr.mockResolvedValue(ncrRow({ reworkQty: 6, remakeQty: 4 }));
      (getNcrRequestedReinspectionQty as Mock).mockResolvedValue(3);

      await request();

      expect(insertedInto(qualityInspections)[0].quantity).toBe(7);
      expect(ncrUpdates()).toEqual([{ status: NcrStatus.PENDING_QC }]);
    });

    it('accepts a quantity equal to what is left', async () => {
      findNcr.mockResolvedValue(ncrRow({ reworkQty: 6, remakeQty: 4 }));
      (getNcrRequestedReinspectionQty as Mock).mockResolvedValue(3);

      await request(7);

      expect(insertedInto(qualityInspections)).toHaveLength(1);
    });

    it.each([NcrStatus.APPROVED, NcrStatus.PENDING_QC])(
      'creates a DRAFT OQC tied to the NCR, its job and the final operation from %s',
      async (status) => {
        findNcr.mockResolvedValue(ncrRow({ status }));

        await request(5);

        expect(getNcrRequestedReinspectionQty).toHaveBeenCalledWith(tx, ncrId);
        expect(getJobFinalOperation).toHaveBeenCalledWith(mockDb, jobId);
        expect(generateOqcCode).toHaveBeenCalledWith(tx, expect.any(Date));
        expect(insertedInto(qualityInspections)).toEqual([
          {
            quantity: 5,
            requestedAt: expect.any(Date) as unknown,
            inspectionNo: 'OQC-2026-00007',
            inspectionType: QualityInspectionType.OQC,
            productionJobId: jobId,
            productionJobOperationId: 'final-operation-id',
            itemId,
            ncrId,
            status: QualityInspectionStatus.DRAFT,
            createdBy: userId,
          },
        ]);
        expect(ncrUpdates()).toEqual([{ status: NcrStatus.PENDING_QC }]);
        expect(insertedInto(ncrLogs)).toEqual([
          {
            ncrId,
            action: NcrLogAction.OQC_REQUESTED,
            content: 'Yêu cầu OQC lại (SL 5)',
            performedBy: userId,
          },
        ]);
      },
    );
  });
});
