import { vi } from 'vitest';

import { chainable } from '../../test-utils/chainable-mock.js';
import {
  ncrLogs,
  NcrLogAction,
  NcrOriginType,
  ncrs,
  NcrStatus,
  NcrType,
  ProductionOrderStatus,
  StockQualityStatus,
} from '../../database/schemas/index.js';
import type { DbTransaction } from '../../database/database.type.js';
import {
  closeNcrAfterOqc,
  closeNcrIfProductionOrdersDone,
  createNcrFromOqc,
  createNcrFromReceiptShortage,
  generateNcrCode,
} from './ncrs.write.js';

const userId = 'user-id';
const jobId = 'job-id';

type Write = { table: unknown; payload: Record<string, unknown> };

// Giả transaction: `select` trả lần lượt các kết quả xếp sẵn; ghi insert/update vào sổ để kiểm.
const buildTx = (
  selectResults: unknown[][],
  closeResult: unknown[] = [{ id: 'ncr-id' }],
) => {
  const inserts: Write[] = [];
  const updates: Write[] = [];
  const select = vi.fn();
  for (const selectResult of selectResults) {
    select.mockReturnValueOnce(chainable(selectResult));
  }
  const tx = {
    execute: vi.fn().mockResolvedValue(undefined),
    select,
    insert: vi.fn((table: unknown) => ({
      values: vi.fn((payload: Record<string, unknown>) => {
        inserts.push({ table, payload });
        return chainable([{ id: 'new-ncr-id' }]) as unknown;
      }),
    })),
    update: vi.fn((table: unknown) => ({
      set: vi.fn((payload: Record<string, unknown>) => {
        updates.push({ table, payload });
        return chainable(closeResult) as unknown;
      }),
    })),
  };

  return { tx, inserts, updates, asTx: tx as unknown as DbTransaction };
};

describe('generateNcrCode', () => {
  it('numbers the next NCR after the highest code of the year, padded to 5 digits', async () => {
    const { tx, asTx } = buildTx([[{ lastNumber: 41 }]]);

    const code = await generateNcrCode(asTx, new Date('2026-06-15T05:00:00Z'));

    expect(code).toBe('NCR-2026-00042');
    expect(tx.execute).toHaveBeenCalledTimes(1);
  });

  it('starts at 00001 when the year has no NCR yet', async () => {
    const { asTx } = buildTx([[{ lastNumber: 0 }]]);

    expect(await generateNcrCode(asTx, new Date('2026-06-15T05:00:00Z'))).toBe(
      'NCR-2026-00001',
    );
  });

  it('takes the year in Vietnam time, so late 31 December UTC already belongs to the new year', async () => {
    const { asTx } = buildTx([[{ lastNumber: 0 }]]);

    // 18:00 UTC ngày 31/12 là 01:00 ngày 01/01 giờ Việt Nam.
    expect(await generateNcrCode(asTx, new Date('2026-12-31T18:00:00Z'))).toBe(
      'NCR-2027-00001',
    );
  });

  it('keeps the old year while it is still 31 December in Vietnam', async () => {
    const { asTx } = buildTx([[{ lastNumber: 9 }]]);

    expect(await generateNcrCode(asTx, new Date('2026-12-31T16:00:00Z'))).toBe(
      'NCR-2026-00010',
    );
  });
});

describe('createNcrFromOqc', () => {
  const input = {
    qualityInspectionId: 'oqc-id',
    productionJobId: jobId,
    ngQty: 3,
    defectDescription: 'Trầy xước',
    userId,
  };

  beforeEach(() => {
    vi.useFakeTimers().setSystemTime(new Date('2026-11-30T05:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('writes nothing when the job no longer exists', async () => {
    const { tx, asTx } = buildTx([[]]);

    await createNcrFromOqc(asTx, input);

    expect(tx.insert).not.toHaveBeenCalled();
    expect(tx.select).toHaveBeenCalledTimes(1);
  });

  it('opens an internal OQC-origin NCR with the order of the job and logs its creation', async () => {
    const { inserts, asTx } = buildTx([
      [{ itemId: 'item-id', orderId: 'order-id' }],
      [{ parentNcrId: null }],
      [{ lastNumber: 4 }],
    ]);

    await createNcrFromOqc(asTx, input);

    expect(inserts).toEqual([
      {
        table: ncrs,
        payload: {
          code: 'NCR-2026-00005',
          type: NcrType.INTERNAL,
          originType: NcrOriginType.OQC,
          qualityInspectionId: 'oqc-id',
          productionJobId: jobId,
          parentNcrId: null,
          itemId: 'item-id',
          orderId: 'order-id',
          ngQty: 3,
          defectDescription: 'Trầy xước',
          createdBy: userId,
        },
      },
      {
        table: ncrLogs,
        payload: {
          ncrId: 'new-ncr-id',
          action: NcrLogAction.CREATED,
          content: 'Tự sinh từ OQC sàng lọc',
          performedBy: userId,
        },
      },
    ]);
  });

  it('links the new NCR to the earlier NCR when the OQC was a re-inspection of it', async () => {
    const { inserts, asTx } = buildTx([
      [{ itemId: 'item-id', orderId: 'order-id' }],
      [{ parentNcrId: 'earlier-ncr-id' }],
      [{ lastNumber: 0 }],
    ]);

    await createNcrFromOqc(asTx, input);

    expect(inserts[0].payload.parentNcrId).toBe('earlier-ncr-id');
  });

  it('still opens the NCR, without a parent, when the OQC row cannot be read', async () => {
    const { inserts, asTx } = buildTx([
      [{ itemId: 'item-id', orderId: null }],
      [],
      [{ lastNumber: 0 }],
    ]);

    await createNcrFromOqc(asTx, input);

    expect(inserts[0].payload.parentNcrId).toBeUndefined();
    expect(inserts[0].payload.orderId).toBeNull();
  });
});

describe('createNcrFromReceiptShortage', () => {
  const input = {
    inventoryReceiptId: 'receipt-id',
    productionJobId: jobId,
    shortageQty: 2,
    qualityStatus: StockQualityStatus.NG,
    defectDescription: 'Kho đếm thiếu 2',
    userId,
  };

  beforeEach(() => {
    vi.useFakeTimers().setSystemTime(new Date('2026-11-30T05:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('writes nothing when the job no longer exists', async () => {
    const { tx, asTx } = buildTx([[]]);

    await createNcrFromReceiptShortage(asTx, input);

    expect(tx.insert).not.toHaveBeenCalled();
  });

  it('opens an internal RECEIPT-origin NCR for the shortage, with no inspection link', async () => {
    const { inserts, asTx } = buildTx([
      [{ itemId: 'item-id', orderId: 'order-id' }],
      [{ lastNumber: 11 }],
    ]);

    await createNcrFromReceiptShortage(asTx, input);

    expect(inserts).toEqual([
      {
        table: ncrs,
        payload: {
          code: 'NCR-2026-00012',
          type: NcrType.INTERNAL,
          originType: NcrOriginType.RECEIPT,
          inventoryReceiptId: 'receipt-id',
          productionJobId: jobId,
          itemId: 'item-id',
          orderId: 'order-id',
          ngQty: 2,
          qualityStatus: StockQualityStatus.NG,
          defectDescription: 'Kho đếm thiếu 2',
          createdBy: userId,
        },
      },
      {
        table: ncrLogs,
        payload: {
          ncrId: 'new-ncr-id',
          action: NcrLogAction.CREATED,
          content: 'Tự sinh từ phiếu nhập kho thành phẩm đếm thiếu',
          performedBy: userId,
        },
      },
    ]);
    expect(inserts[0].payload).not.toHaveProperty('qualityInspectionId');
  });
});

describe('closeNcrAfterOqc', () => {
  it('does nothing when the OQC is not a re-inspection of an NCR', async () => {
    const { tx, asTx } = buildTx([[{ ncrId: null }]]);

    await closeNcrAfterOqc(asTx, 'oqc-id', userId);

    expect(tx.update).not.toHaveBeenCalled();
    expect(tx.insert).not.toHaveBeenCalled();
  });

  it('does nothing when the OQC row is missing', async () => {
    const { tx, asTx } = buildTx([[]]);

    await closeNcrAfterOqc(asTx, 'oqc-id', userId);

    expect(tx.update).not.toHaveBeenCalled();
  });

  it('closes the NCR waiting for QC and logs CLOSED', async () => {
    const { updates, inserts, asTx } = buildTx([[{ ncrId: 'ncr-id' }]]);

    await closeNcrAfterOqc(asTx, 'oqc-id', userId);

    expect(updates).toEqual([
      {
        table: ncrs,
        payload: {
          status: NcrStatus.CLOSED,
          closedAt: expect.any(Date) as unknown,
        },
      },
    ]);
    expect(inserts).toEqual([
      {
        table: ncrLogs,
        payload: {
          ncrId: 'ncr-id',
          action: NcrLogAction.CLOSED,
          content: 'OQC lại đã xong — đóng NCR',
          performedBy: userId,
        },
      },
    ]);
  });

  it('writes no log when the NCR was no longer waiting for QC (the update matched no row)', async () => {
    const { updates, inserts, asTx } = buildTx([[{ ncrId: 'ncr-id' }]], []);

    await closeNcrAfterOqc(asTx, 'oqc-id', userId);

    expect(updates).toHaveLength(1);
    expect(inserts).toHaveLength(0);
  });
});

describe('closeNcrIfProductionOrdersDone', () => {
  const orderWith = (status: ProductionOrderStatus) => ({ status });

  it('does nothing when the NCR does not exist', async () => {
    const { tx, asTx } = buildTx([[]]);

    await closeNcrIfProductionOrdersDone(asTx, 'ncr-id', userId);

    expect(tx.select).toHaveBeenCalledTimes(1);
    expect(tx.update).not.toHaveBeenCalled();
  });

  it.each([
    ['rework only', { reworkQty: 5, remakeQty: 0 }],
    ['remake only', { reworkQty: 0, remakeQty: 5 }],
  ])(
    'closes an NCR with %s once its one production order is COMPLETED',
    async (_label, quantities) => {
      const { updates, inserts, asTx } = buildTx([
        [quantities],
        [orderWith(ProductionOrderStatus.COMPLETED)],
      ]);

      await closeNcrIfProductionOrdersDone(asTx, 'ncr-id', userId);

      expect(updates).toEqual([
        {
          table: ncrs,
          payload: {
            status: NcrStatus.CLOSED,
            closedAt: expect.any(Date) as unknown,
          },
        },
      ]);
      expect(inserts[0].payload).toEqual({
        ncrId: 'ncr-id',
        action: NcrLogAction.CLOSED,
        content: 'LSX phụ đã hoàn thành — đóng NCR',
        performedBy: userId,
      });
    },
  );

  it('keeps the NCR open while its production order is not COMPLETED', async () => {
    const { tx, asTx } = buildTx([
      [{ reworkQty: 5, remakeQty: 0 }],
      [orderWith(ProductionOrderStatus.PENDING)],
    ]);

    await closeNcrIfProductionOrdersDone(asTx, 'ncr-id', userId);

    expect(tx.update).not.toHaveBeenCalled();
  });

  it('keeps the NCR open when only one of the two required orders is COMPLETED', async () => {
    const { tx, asTx } = buildTx([
      [{ reworkQty: 5, remakeQty: 3 }],
      [
        orderWith(ProductionOrderStatus.COMPLETED),
        orderWith(ProductionOrderStatus.APPROVED),
      ],
    ]);

    await closeNcrIfProductionOrdersDone(asTx, 'ncr-id', userId);

    expect(tx.update).not.toHaveBeenCalled();
  });

  it('keeps the NCR open when the second required order has not been created yet', async () => {
    const { tx, asTx } = buildTx([
      [{ reworkQty: 5, remakeQty: 3 }],
      [orderWith(ProductionOrderStatus.COMPLETED)],
    ]);

    await closeNcrIfProductionOrdersDone(asTx, 'ncr-id', userId);

    expect(tx.update).not.toHaveBeenCalled();
  });

  it('closes an NCR needing both orders once both are COMPLETED', async () => {
    const { updates, asTx } = buildTx([
      [{ reworkQty: 5, remakeQty: 3 }],
      [
        orderWith(ProductionOrderStatus.COMPLETED),
        orderWith(ProductionOrderStatus.COMPLETED),
      ],
    ]);

    await closeNcrIfProductionOrdersDone(asTx, 'ncr-id', userId);

    expect(updates).toHaveLength(1);
  });

  it('writes no log when another caller already closed the NCR (the update matched no row)', async () => {
    const { updates, inserts, asTx } = buildTx(
      [
        [{ reworkQty: 5, remakeQty: 0 }],
        [orderWith(ProductionOrderStatus.COMPLETED)],
      ],
      [],
    );

    await closeNcrIfProductionOrdersDone(asTx, 'ncr-id', userId);

    expect(updates).toHaveLength(1);
    expect(inserts).toHaveLength(0);
  });
});
