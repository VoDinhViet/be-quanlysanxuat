import { HttpStatus } from '@nestjs/common';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { vi } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import type { DbTransaction } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  QualityEvidenceKind,
  qualityInspectionEvidences,
  QualityInspectionOriginType,
  QualityInspectionStatus,
  QualityInspectionType,
  qualityInspections,
  supplierReturns,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { syncReceiptIqcStatus } from '../inventory-receipts/inventory-receipts.write.js';
import { closeJobIfQcCovered } from '../oqc/oqc.query.js';
import {
  cancelReceiptInspections,
  completeIqcAfterSupplierReturn,
  linkQcFiles,
} from './iqc.write.js';

// Hai module này kéo theo cả miền kho/OQC; spec chỉ cần biết chúng được gọi đúng tham số và thứ tự.
vi.mock('../inventory-receipts/inventory-receipts.write.js', () => ({
  syncReceiptIqcStatus: vi.fn(),
}));
vi.mock('../oqc/oqc.query.js', () => ({ closeJobIfQcCovered: vi.fn() }));

const syncReceiptIqcStatusMock = vi.mocked(syncReceiptIqcStatus);
const closeJobIfQcCoveredMock = vi.mocked(closeJobIfQcCovered);

const iqcId = 'iqc-id';
const receiptId = 'receipt-id';
const userId = 'user-id';
const productionJobId = 'job-id';

const sqlParamsOf = (condition: unknown) =>
  new PgDialect().sqlToQuery(condition as SQL);

type RecordedUpdate = { table: unknown; set: unknown; where: SQL };

// Mọi lệnh ghi và mock bên ngoài đẩy tên vào `events` để kiểm thứ tự.
function buildTransaction(options: {
  inspection?: Record<string, unknown>;
  postedReturns?: unknown[];
  events: string[];
}) {
  const updates: RecordedUpdate[] = [];
  const inserts: { table: unknown; values: unknown }[] = [];
  const selectCalls: Record<string, unknown[]> = {};

  const selectChain: unknown = new Proxy(
    {},
    {
      get(_target, property) {
        if (property === 'then') {
          return (resolve: (value: unknown) => void) =>
            resolve(options.postedReturns ?? []);
        }
        return (...args: unknown[]) => {
          selectCalls[String(property)] = args;
          return selectChain;
        };
      },
    },
  );

  const tx = {
    query: {
      qualityInspections: {
        findFirst: vi.fn().mockResolvedValue(options.inspection),
      },
    },
    select: vi.fn(() => {
      options.events.push('select');
      return selectChain;
    }),
    update: vi.fn((table: unknown) => ({
      set: (set: unknown) => ({
        where: (where: SQL) => {
          updates.push({ table, set, where });
          options.events.push(
            table === supplierReturns
              ? 'update:supplier_returns'
              : 'update:quality_inspections',
          );
          // Có thể await thẳng, hoặc nối `.returning()` như `completeIqcAfterSupplierReturn`.
          return Object.assign(Promise.resolve(), {
            returning: () => Promise.resolve([{ id: iqcId }]),
          });
        },
      }),
    })),
    insert: vi.fn((table: unknown) => ({
      values: (values: unknown) => {
        inserts.push({ table, values });
        options.events.push('insert');
        return Promise.resolve();
      },
    })),
  };

  return { tx, updates, inserts, selectCalls };
}

const exceptionOf = async (action: Promise<unknown>) => {
  try {
    await action;
  } catch (error) {
    const exception = error as AppException;
    return {
      status: exception.getStatus(),
      errorCode: (exception.getResponse() as { errorCode?: string }).errorCode,
    };
  }
  return undefined;
};

describe('completeIqcAfterSupplierReturn', () => {
  let events: string[];

  beforeEach(() => {
    events = [];
    syncReceiptIqcStatusMock.mockReset();
    syncReceiptIqcStatusMock.mockImplementation(() => {
      events.push('syncReceiptIqcStatus');
      return Promise.resolve();
    });
    closeJobIfQcCoveredMock.mockReset();
    closeJobIfQcCoveredMock.mockImplementation(() => {
      events.push('closeJobIfQcCovered');
      return Promise.resolve();
    });
  });

  const waitingReturnInspection = (
    overrides: Record<string, unknown> = {},
  ) => ({
    status: QualityInspectionStatus.IN_PROGRESS,
    productionJobId: null,
    originType: QualityInspectionOriginType.INVENTORY_RECEIPT,
    originId: receiptId,
    ...overrides,
  });

  it('rejects an unknown inspection with E138 404 and writes nothing', async () => {
    const { tx, updates } = buildTransaction({ events });

    expect(
      await exceptionOf(
        completeIqcAfterSupplierReturn(
          tx as never as DbTransaction,
          iqcId,
          userId,
        ),
      ),
    ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E138 });
    expect(updates).toEqual([]);
    expect(syncReceiptIqcStatusMock).not.toHaveBeenCalled();
    expect(closeJobIfQcCoveredMock).not.toHaveBeenCalled();
  });

  it.each([
    QualityInspectionStatus.DRAFT,
    QualityInspectionStatus.PENDING,
    QualityInspectionStatus.COMPLETED,
    QualityInspectionStatus.CANCELLED,
  ] as const)(
    'rejects an inspection that is %s with E164 409 and writes nothing',
    async (status) => {
      const { tx, updates } = buildTransaction({
        inspection: waitingReturnInspection({
          status,
          productionJobId,
        }),
        events,
      });

      expect(
        await exceptionOf(
          completeIqcAfterSupplierReturn(
            tx as never as DbTransaction,
            iqcId,
            userId,
          ),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E164 });
      expect(updates).toEqual([]);
      expect(syncReceiptIqcStatusMock).not.toHaveBeenCalled();
      expect(closeJobIfQcCoveredMock).not.toHaveBeenCalled();
    },
  );

  it('looks up only an IQC inspection with the given id', async () => {
    const { tx } = buildTransaction({
      inspection: waitingReturnInspection(),
      events,
    });

    await completeIqcAfterSupplierReturn(
      tx as never as DbTransaction,
      iqcId,
      userId,
    );

    const [findArgs] = tx.query.qualityInspections.findFirst.mock.calls[0] as [
      { where: unknown },
    ];
    expect(findArgs.where).toEqual({
      inspectionType: QualityInspectionType.IQC,
      id: iqcId,
    });
  });

  it('completes a waiting-return inspection by changing only its status', async () => {
    const { tx, updates } = buildTransaction({
      inspection: waitingReturnInspection(),
      events,
    });

    await completeIqcAfterSupplierReturn(
      tx as never as DbTransaction,
      iqcId,
      userId,
    );

    expect(updates).toHaveLength(1);
    expect(updates[0].table).toBe(qualityInspections);
    expect(updates[0].set).toEqual({
      status: QualityInspectionStatus.COMPLETED,
    });
    expect(sqlParamsOf(updates[0].where).params).toEqual([
      iqcId,
      QualityInspectionStatus.IN_PROGRESS,
    ]);
  });

  it('does not record a new attempt or evidence for the completion', async () => {
    const { tx, inserts } = buildTransaction({
      inspection: waitingReturnInspection(),
      events,
    });

    await completeIqcAfterSupplierReturn(
      tx as never as DbTransaction,
      iqcId,
      userId,
    );

    expect(tx.insert).not.toHaveBeenCalled();
    expect(inserts).toEqual([]);
  });

  it('syncs the receipt after the status update, with the origin of the inspection', async () => {
    const inspection = waitingReturnInspection();
    const { tx } = buildTransaction({ inspection, events });

    await completeIqcAfterSupplierReturn(
      tx as never as DbTransaction,
      iqcId,
      userId,
    );

    expect(syncReceiptIqcStatusMock).toHaveBeenCalledWith(tx, inspection);
    expect(events).toEqual([
      'update:quality_inspections',
      'syncReceiptIqcStatus',
    ]);
  });

  it('does not touch the job when the inspection has no production job', async () => {
    const { tx } = buildTransaction({
      inspection: waitingReturnInspection({ productionJobId: null }),
      events,
    });

    await completeIqcAfterSupplierReturn(
      tx as never as DbTransaction,
      iqcId,
      userId,
    );

    expect(closeJobIfQcCoveredMock).not.toHaveBeenCalled();
  });

  it('tries to close the job last when the inspection is anchored to one', async () => {
    const { tx } = buildTransaction({
      inspection: waitingReturnInspection({ productionJobId }),
      events,
    });

    await completeIqcAfterSupplierReturn(
      tx as never as DbTransaction,
      iqcId,
      userId,
    );

    expect(closeJobIfQcCoveredMock).toHaveBeenCalledWith(
      tx,
      productionJobId,
      userId,
    );
    expect(events).toEqual([
      'update:quality_inspections',
      'syncReceiptIqcStatus',
      'closeJobIfQcCovered',
    ]);
  });
});

describe('linkQcFiles', () => {
  it('inserts nothing when there is no file', async () => {
    const { tx, inserts } = buildTransaction({ events: [] });

    await linkQcFiles(
      tx as never as DbTransaction,
      'result-id',
      QualityEvidenceKind.QC_EVIDENCE,
      [],
    );

    expect(tx.insert).not.toHaveBeenCalled();
    expect(inserts).toEqual([]);
  });

  it('links every file to the attempt in one insert, keeping the order and the kind', async () => {
    const { tx, inserts } = buildTransaction({ events: [] });

    await linkQcFiles(
      tx as never as DbTransaction,
      'result-id',
      QualityEvidenceKind.DISPOSITION_EVIDENCE,
      ['file-1', 'file-2'],
    );

    expect(tx.insert).toHaveBeenCalledTimes(1);
    expect(inserts[0].table).toBe(qualityInspectionEvidences);
    expect(inserts[0].values).toEqual([
      {
        qualityInspectionResultId: 'result-id',
        fileId: 'file-1',
        kind: QualityEvidenceKind.DISPOSITION_EVIDENCE,
      },
      {
        qualityInspectionResultId: 'result-id',
        fileId: 'file-2',
        kind: QualityEvidenceKind.DISPOSITION_EVIDENCE,
      },
    ]);
  });

  it('never deletes or updates earlier evidence of the attempt', async () => {
    const { tx, updates } = buildTransaction({ events: [] });

    await linkQcFiles(
      tx as never as DbTransaction,
      'result-id',
      QualityEvidenceKind.QC_EVIDENCE,
      ['file-1'],
    );

    expect(updates).toEqual([]);
  });
});

describe('cancelReceiptInspections', () => {
  it('rejects a receipt with a posted supplier return with E290 409 and writes nothing', async () => {
    const events: string[] = [];
    const { tx, updates } = buildTransaction({
      postedReturns: [{ id: 'return-id' }],
      events,
    });

    expect(
      await exceptionOf(
        cancelReceiptInspections(tx as never as DbTransaction, receiptId),
      ),
    ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E290 });
    expect(updates).toEqual([]);
    expect(events).toEqual(['select']);
  });

  it('looks for a posted return of the receipt, stopping at the first one', async () => {
    const { tx, selectCalls } = buildTransaction({ events: [] });

    await cancelReceiptInspections(tx as never as DbTransaction, receiptId);

    expect(sqlParamsOf(selectCalls.where[0]).params).toEqual([
      receiptId,
      InventoryDocumentStatus.POSTED,
    ]);
    expect(selectCalls.limit).toEqual([1]);
  });

  it('cancels the draft supplier returns first, then the inspections', async () => {
    const events: string[] = [];
    const { tx, updates } = buildTransaction({ events });

    await cancelReceiptInspections(tx as never as DbTransaction, receiptId);

    expect(events).toEqual([
      'select',
      'update:supplier_returns',
      'update:quality_inspections',
    ]);
    expect(updates[0].table).toBe(supplierReturns);
    expect(updates[0].set).toEqual({
      status: InventoryDocumentStatus.CANCELLED,
    });
    expect(updates[1].table).toBe(qualityInspections);
    expect(updates[1].set).toEqual({
      status: QualityInspectionStatus.CANCELLED,
    });
  });

  it('cancels only the draft returns of the receipt, never a posted one', async () => {
    const { tx, updates } = buildTransaction({ events: [] });

    await cancelReceiptInspections(tx as never as DbTransaction, receiptId);

    expect(sqlParamsOf(updates[0].where).params).toEqual([
      receiptId,
      InventoryDocumentStatus.DRAFT,
    ]);
  });

  it('cancels every IQC inspection of the receipt whatever its status', async () => {
    const { tx, updates } = buildTransaction({ events: [] });

    await cancelReceiptInspections(tx as never as DbTransaction, receiptId);

    const { sql: whereSql, params } = sqlParamsOf(updates[1].where);
    expect(params).toEqual([
      QualityInspectionType.IQC,
      QualityInspectionOriginType.INVENTORY_RECEIPT,
      receiptId,
    ]);
    expect(whereSql).not.toContain('"status"');
  });
});
