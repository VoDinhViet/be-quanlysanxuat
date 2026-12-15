import '../items/dto/item-ref.res.dto.js';

import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { DRIZZLE } from '../../database/database.module.js';
import {
  IqcDisposition,
  IqcResult,
  QualityEvidenceKind,
  QualityInspectionDecision,
  QualityInspectionOriginType,
  QualityInspectionStatus,
  QualityInspectionType,
  qualityInspectionResults,
  qualityInspections,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { syncReceiptIqcStatus } from '../inventory-receipts/inventory-receipts.write.js';
import { SupplierReturnsService } from '../supplier-returns/supplier-returns.service.js';
import { IqcService } from './iqc.service.js';
import { linkQcFiles } from './iqc.write.js';

vi.mock('../supplier-returns/supplier-returns.service.js', () => ({
  SupplierReturnsService: class {},
}));
vi.mock('../files/files.service.js', () => ({ FilesService: class {} }));
vi.mock('../inventory-receipts/inventory-receipts.write.js', () => ({
  syncReceiptIqcStatus: vi.fn(),
}));
vi.mock('../oqc/oqc.query.js', () => ({ closeJobIfQcCovered: vi.fn() }));
vi.mock('../outsourcing-orders/outsourcing-orders.query.js', () => ({
  recomputeOutsourcingOrderStatus: vi.fn(),
}));
vi.mock('./iqc.write.js', () => ({ linkQcFiles: vi.fn() }));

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

describe('IqcService confirmIqc', () => {
  let service: IqcService;
  let mockDb: {
    query: { qualityInspections: { findFirst: Mock } };
    transaction: Mock;
  };
  let tx: {
    select: Mock;
    insert: Mock;
    update: Mock;
  };
  let filesService: { linkFiles: Mock };
  let supplierReturnsService: { createFromIqcDisposition: Mock };
  let attemptValues: Mock;
  let setValues: Mock;

  const iqcId = 'iqc-id';
  const userId = 'caller-user-id';
  const requestedAt = new Date('2026-03-01T03:00:00.000Z');

  // Dòng IQC nhập tay trên một phiếu nhập: có NCC, chưa kiểm.
  const savableInspection = {
    quantity: 10,
    status: QualityInspectionStatus.DRAFT,
    requestedAt,
    originType: QualityInspectionOriginType.INVENTORY_RECEIPT,
    originId: 'receipt-id',
    inventoryReceiptItemId: 'receipt-line-id',
    purchaseOrderId: 'purchase-order-id',
    supplierId: 'supplier-id',
    itemId: 'item-id',
    itemCode: 'ITEM-1',
    itemName: 'Vật tư 1',
    productionJobId: null as string | null,
  };
  // Hàng bị khoá FOR UPDATE trong transaction: chưa confirm lần nào.
  const freshLock = {
    startedAt: null as Date | null,
    approvedAt: null as Date | null,
    status: QualityInspectionStatus.DRAFT,
    attemptCount: 0,
  };

  const arrange = (
    options: {
      inspection?: Partial<typeof savableInspection> | null;
      lock?: Partial<typeof freshLock> | null;
    } = {},
  ) => {
    mockDb.query.qualityInspections.findFirst.mockResolvedValue(
      options.inspection === null
        ? undefined
        : { ...savableInspection, ...options.inspection },
    );
    tx.select.mockReturnValueOnce(
      chainable(
        options.lock === null ? [] : [{ ...freshLock, ...options.lock }],
      ),
    );
  };
  const expectNoWrites = () => {
    expect(mockDb.transaction).not.toHaveBeenCalled();
    expect(tx.insert).not.toHaveBeenCalled();
    expect(tx.update).not.toHaveBeenCalled();
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    attemptValues = vi.fn(() => chainable([{ id: 'attempt-id' }]) as unknown);
    setValues = vi.fn(() => chainable(undefined) as unknown);
    tx = {
      select: vi.fn(),
      insert: vi.fn(() => ({ values: attemptValues })),
      update: vi.fn(() => ({ set: setValues })),
    };
    mockDb = {
      query: { qualityInspections: { findFirst: vi.fn() } },
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    filesService = { linkFiles: vi.fn().mockResolvedValue(undefined) };
    supplierReturnsService = {
      createFromIqcDisposition: vi.fn().mockResolvedValue(undefined),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        IqcService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: FilesService, useValue: filesService },
        { provide: SupplierReturnsService, useValue: supplierReturnsService },
      ],
    }).compile();
    service = moduleRef.get(IqcService);
  });

  describe('guards before the transaction', () => {
    it('rejects an unknown IQC with 404 E138', async () => {
      arrange({ inspection: null });

      expect(
        await errorOf(
          service.confirmIqc(iqcId, { result: IqcResult.PASS }, userId),
        ),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E138 });
      expect(filesService.linkFiles).not.toHaveBeenCalled();
      expectNoWrites();
    });

    it('rejects a cancelled IQC with 409 E288', async () => {
      arrange({ inspection: { status: QualityInspectionStatus.CANCELLED } });

      expect(
        await errorOf(
          service.confirmIqc(iqcId, { result: IqcResult.PASS }, userId),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E288 });
      expectNoWrites();
    });

    it('rejects an IQC already waiting for the supplier return with 409 E159', async () => {
      arrange({ inspection: { status: QualityInspectionStatus.IN_PROGRESS } });

      expect(
        await errorOf(
          service.confirmIqc(iqcId, { result: IqcResult.PASS }, userId),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E159 });
      expectNoWrites();
    });

    it('rejects a completed IQC with 409 E354 and writes nothing', async () => {
      arrange({ inspection: { status: QualityInspectionStatus.COMPLETED } });

      expect(
        await errorOf(
          service.confirmIqc(iqcId, { result: IqcResult.PASS }, userId),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E354 });
      expect(filesService.linkFiles).not.toHaveBeenCalled();
      expectNoWrites();
    });

    it.each([QualityInspectionStatus.DRAFT, QualityInspectionStatus.PENDING])(
      'lets a %s IQC be confirmed again',
      async (status) => {
        arrange({
          inspection: { status },
          lock: { status, startedAt: new Date(), attemptCount: 2 },
        });

        await service.confirmIqc(iqcId, { result: IqcResult.PASS }, userId);

        expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      },
    );

    it.each([
      ['no disposition', undefined],
      ['CONCESSION', IqcDisposition.CONCESSION],
      ['RETURN', IqcDisposition.RETURN],
    ])(
      'rejects a sort split sent with %s with 400 E161',
      async (_label, disposition) => {
        arrange();

        expect(
          await errorOf(
            service.confirmIqc(
              iqcId,
              { result: IqcResult.FAIL, disposition, sortOkQty: 5 },
              userId,
            ),
          ),
        ).toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E161,
        });
        expectNoWrites();
      },
    );

    it.each([
      ['only the OK quantity', { sortOkQty: 10 }],
      ['only the NG quantity', { sortNgQty: 10 }],
      ['neither quantity', {}],
    ])('rejects SORT with %s with 400 E162', async (_label, split) => {
      arrange();

      expect(
        await errorOf(
          service.confirmIqc(
            iqcId,
            {
              result: IqcResult.FAIL,
              disposition: IqcDisposition.SORT,
              ...split,
            },
            userId,
          ),
        ),
      ).toEqual({ status: HttpStatus.BAD_REQUEST, errorCode: ErrorCode.E162 });
      expectNoWrites();
    });

    it('rejects a SORT split that does not add up to the lot with 400 E160', async () => {
      arrange();

      expect(
        await errorOf(
          service.confirmIqc(
            iqcId,
            {
              result: IqcResult.FAIL,
              disposition: IqcDisposition.SORT,
              sortOkQty: 6,
              sortNgQty: 3,
            },
            userId,
          ),
        ),
      ).toEqual({ status: HttpStatus.BAD_REQUEST, errorCode: ErrorCode.E160 });
      expectNoWrites();
    });

    it('adds the SORT split on the scaled integer so 0.1 + 0.2 matches a 0.3 lot', async () => {
      arrange({ inspection: { quantity: 0.3 } });

      await service.confirmIqc(
        iqcId,
        {
          result: IqcResult.FAIL,
          disposition: IqcDisposition.SORT,
          sortOkQty: 0.1,
          sortNgQty: 0.2,
        },
        userId,
      );

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
    });

    it('validates the sort split before it links any file', async () => {
      arrange();

      await errorOf(
        service.confirmIqc(
          iqcId,
          {
            result: IqcResult.FAIL,
            sortOkQty: 5,
            qcEvidenceFileIds: ['file-1'],
          },
          userId,
        ),
      );

      expect(filesService.linkFiles).not.toHaveBeenCalled();
    });

    it.each([
      [
        'SORT',
        {
          disposition: IqcDisposition.SORT,
          sortOkQty: 0,
          sortNgQty: 10,
        },
      ],
      ['RETURN', { disposition: IqcDisposition.RETURN }],
    ])(
      'rejects FAIL + %s on an IQC without a supplier with 400 E254',
      async (_label, decision) => {
        arrange({ inspection: { supplierId: null as never } });

        expect(
          await errorOf(
            service.confirmIqc(
              iqcId,
              { result: IqcResult.FAIL, ...decision },
              userId,
            ),
          ),
        ).toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E254,
        });
        expectNoWrites();
      },
    );

    it.each([
      ['PASS', { result: IqcResult.PASS }],
      ['FAIL without a disposition', { result: IqcResult.FAIL }],
      [
        'FAIL + CONCESSION',
        { result: IqcResult.FAIL, disposition: IqcDisposition.CONCESSION },
      ],
    ])(
      'accepts %s on an IQC without a supplier (no return to create)',
      async (_label, request) => {
        arrange({ inspection: { supplierId: null as never } });

        await service.confirmIqc(iqcId, request, userId);

        expect(mockDb.transaction).toHaveBeenCalledTimes(1);
        expect(
          supplierReturnsService.createFromIqcDisposition,
        ).not.toHaveBeenCalled();
      },
    );

    it('links every evidence file (QC first, then disposition) once, before the transaction', async () => {
      arrange();

      await service.confirmIqc(
        iqcId,
        {
          result: IqcResult.FAIL,
          disposition: IqcDisposition.CONCESSION,
          qcEvidenceFileIds: ['qc-1', 'qc-2'],
          dispositionEvidenceFileIds: ['disposition-1'],
        },
        userId,
      );

      expect(filesService.linkFiles).toHaveBeenCalledTimes(1);
      expect(filesService.linkFiles).toHaveBeenCalledWith([
        'qc-1',
        'qc-2',
        'disposition-1',
      ]);
    });
  });

  describe('lock inside the transaction', () => {
    it('rejects with 409 E159 when the locked row is gone', async () => {
      arrange({ lock: null });

      expect(
        await errorOf(
          service.confirmIqc(iqcId, { result: IqcResult.PASS }, userId),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E159 });
      expect(tx.insert).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('rejects with 409 E288 when a concurrent call cancelled the row', async () => {
      arrange({ lock: { status: QualityInspectionStatus.CANCELLED } });

      expect(
        await errorOf(
          service.confirmIqc(iqcId, { result: IqcResult.PASS }, userId),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E288 });
      expect(tx.insert).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('rejects with 409 E354 when a concurrent call already completed the row', async () => {
      arrange({ lock: { status: QualityInspectionStatus.COMPLETED } });

      expect(
        await errorOf(
          service.confirmIqc(iqcId, { result: IqcResult.PASS }, userId),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E354 });
      expect(tx.insert).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('rejects with 409 E159 when a concurrent call already moved the row to waiting-return', async () => {
      arrange({ lock: { status: QualityInspectionStatus.IN_PROGRESS } });

      expect(
        await errorOf(
          service.confirmIqc(iqcId, { result: IqcResult.PASS }, userId),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E159 });
      expect(tx.insert).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
      expect(syncReceiptIqcStatus).not.toHaveBeenCalled();
    });
  });

  describe('attempt and case row', () => {
    it('appends attempt #1 and mirrors the decision on the case row for a first PASS', async () => {
      arrange();

      await service.confirmIqc(
        iqcId,
        { result: IqcResult.PASS, resultNote: 'Đạt' },
        userId,
      );

      expect(tx.insert).toHaveBeenCalledWith(qualityInspectionResults);
      expect(attemptValues).toHaveBeenCalledWith({
        decision: QualityInspectionDecision.PASS,
        decisionNote: 'Đạt',
        disposition: null,
        dispositionNote: null,
        sortOkQty: null,
        sortNgQty: null,
        qualityInspectionId: iqcId,
        inspectionType: QualityInspectionType.IQC,
        quantity: 10,
        attemptNo: 1,
        inspectedAt: requestedAt,
        resultingStatus: QualityInspectionStatus.COMPLETED,
        inspectedBy: userId,
      });
      expect(tx.update).toHaveBeenCalledWith(qualityInspections);
      expect(setValues).toHaveBeenCalledWith(
        expect.objectContaining({
          decision: QualityInspectionDecision.PASS,
          decisionNote: 'Đạt',
          disposition: null,
          requestedAt,
          status: QualityInspectionStatus.COMPLETED,
          attemptCount: 1,
        }),
      );
    });

    it('numbers the attempt after the locked attempt count', async () => {
      arrange({ lock: { attemptCount: 3, startedAt: new Date() } });

      await service.confirmIqc(iqcId, { result: IqcResult.PASS }, userId);

      expect(attemptValues).toHaveBeenCalledWith(
        expect.objectContaining({ attemptNo: 4 }),
      );
      expect(setValues).toHaveBeenCalledWith(
        expect.objectContaining({ attemptCount: 4 }),
      );
    });

    it('overwrites the inspection date only when one is sent', async () => {
      const newDate = new Date('2026-03-10T08:00:00.000Z');
      arrange();

      await service.confirmIqc(
        iqcId,
        { result: IqcResult.PASS, inspectionDate: newDate },
        userId,
      );

      expect(attemptValues).toHaveBeenCalledWith(
        expect.objectContaining({ inspectedAt: newDate }),
      );
      expect(setValues).toHaveBeenCalledWith(
        expect.objectContaining({ requestedAt: newDate }),
      );
    });

    it.each([
      ['PASS', { result: IqcResult.PASS }, QualityInspectionStatus.COMPLETED],
      [
        'FAIL with no disposition',
        { result: IqcResult.FAIL },
        QualityInspectionStatus.PENDING,
      ],
      [
        'FAIL + CONCESSION',
        { result: IqcResult.FAIL, disposition: IqcDisposition.CONCESSION },
        QualityInspectionStatus.COMPLETED,
      ],
      [
        'FAIL + RETURN',
        { result: IqcResult.FAIL, disposition: IqcDisposition.RETURN },
        QualityInspectionStatus.IN_PROGRESS,
      ],
      [
        'FAIL + SORT',
        {
          result: IqcResult.FAIL,
          disposition: IqcDisposition.SORT,
          sortOkQty: 4,
          sortNgQty: 6,
        },
        QualityInspectionStatus.IN_PROGRESS,
      ],
    ])('writes the %s outcome as %s', async (_label, request, expected) => {
      arrange();

      await service.confirmIqc(iqcId, request, userId);

      expect(attemptValues).toHaveBeenCalledWith(
        expect.objectContaining({ resultingStatus: expected }),
      );
      expect(setValues).toHaveBeenCalledWith(
        expect.objectContaining({ status: expected }),
      );
    });

    it('rejects a disposition sent with a PASS result with 400 E139 and writes nothing', async () => {
      arrange();

      expect(
        await errorOf(
          service.confirmIqc(
            iqcId,
            {
              result: IqcResult.PASS,
              disposition: IqcDisposition.RETURN,
              dispositionNote: 'bỏ qua',
            },
            userId,
          ),
        ),
      ).toEqual({ status: HttpStatus.BAD_REQUEST, errorCode: ErrorCode.E139 });
      expect(filesService.linkFiles).not.toHaveBeenCalled();
      expectNoWrites();
    });

    it('keeps the sort split only for SORT', async () => {
      arrange();

      await service.confirmIqc(
        iqcId,
        {
          result: IqcResult.FAIL,
          disposition: IqcDisposition.SORT,
          dispositionNote: 'Phân loại lại',
          sortOkQty: 4,
          sortNgQty: 6,
        },
        userId,
      );

      expect(attemptValues).toHaveBeenCalledWith(
        expect.objectContaining({
          disposition: IqcDisposition.SORT,
          dispositionNote: 'Phân loại lại',
          sortOkQty: 4,
          sortNgQty: 6,
        }),
      );
    });

    it('clears the sort split of an earlier attempt when this one is not SORT', async () => {
      arrange({ lock: { startedAt: new Date(), attemptCount: 1 } });

      await service.confirmIqc(
        iqcId,
        { result: IqcResult.FAIL, disposition: IqcDisposition.CONCESSION },
        userId,
      );

      expect(setValues).toHaveBeenCalledWith(
        expect.objectContaining({ sortOkQty: null, sortNgQty: null }),
      );
    });

    it('links QC and disposition evidence to the new attempt', async () => {
      arrange();

      await service.confirmIqc(
        iqcId,
        {
          result: IqcResult.FAIL,
          disposition: IqcDisposition.CONCESSION,
          qcEvidenceFileIds: ['qc-1'],
          dispositionEvidenceFileIds: ['disposition-1'],
        },
        userId,
      );

      expect(linkQcFiles).toHaveBeenCalledTimes(2);
      expect(linkQcFiles).toHaveBeenNthCalledWith(
        1,
        tx,
        'attempt-id',
        QualityEvidenceKind.QC_EVIDENCE,
        ['qc-1'],
      );
      expect(linkQcFiles).toHaveBeenNthCalledWith(
        2,
        tx,
        'attempt-id',
        QualityEvidenceKind.DISPOSITION_EVIDENCE,
        ['disposition-1'],
      );
    });
  });

  describe('confirmer and resolver audit', () => {
    const auditKeys = (): string[] => {
      const written = (setValues.mock.calls[0] as unknown[])[0] as object;
      return Object.keys(written).filter((key) =>
        ['inspectedBy', 'startedAt', 'approvedBy', 'approvedAt'].includes(key),
      );
    };

    it('stamps the confirmer on the first confirm only', async () => {
      arrange();
      await service.confirmIqc(iqcId, { result: IqcResult.PASS }, userId);

      expect(setValues).toHaveBeenCalledWith(
        expect.objectContaining({
          inspectedBy: userId,
          startedAt: expect.any(Date) as Date,
        }),
      );

      setValues.mockClear();
      arrange({ lock: { startedAt: new Date('2026-03-02T00:00:00.000Z') } });
      await service.confirmIqc(iqcId, { result: IqcResult.PASS }, 'other-user');

      expect(auditKeys()).not.toContain('inspectedBy');
      expect(auditKeys()).not.toContain('startedAt');
    });

    it('stamps the resolver when a disposition is chosen for the first time', async () => {
      arrange();

      await service.confirmIqc(
        iqcId,
        { result: IqcResult.FAIL, disposition: IqcDisposition.CONCESSION },
        userId,
      );

      expect(setValues).toHaveBeenCalledWith(
        expect.objectContaining({
          approvedBy: userId,
          approvedAt: expect.any(Date) as Date,
        }),
      );
    });

    it('keeps the first resolver when the disposition is chosen again', async () => {
      arrange({
        lock: {
          startedAt: new Date('2026-03-02T00:00:00.000Z'),
          approvedAt: new Date('2026-03-02T00:00:00.000Z'),
        },
      });

      await service.confirmIqc(
        iqcId,
        { result: IqcResult.FAIL, disposition: IqcDisposition.CONCESSION },
        'other-user',
      );

      expect(auditKeys()).toEqual([]);
    });

    it('clears the resolver when the new attempt has no disposition', async () => {
      arrange({
        lock: {
          startedAt: new Date('2026-03-02T00:00:00.000Z'),
          approvedAt: new Date('2026-03-02T00:00:00.000Z'),
        },
      });

      await service.confirmIqc(iqcId, { result: IqcResult.PASS }, userId);

      expect(setValues).toHaveBeenCalledWith(
        expect.objectContaining({ approvedBy: null, approvedAt: null }),
      );
    });
  });
});
