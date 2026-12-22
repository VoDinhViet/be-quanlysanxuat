import { vi, type Mock } from 'vitest';

import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import {
  InventoryDocumentStatus,
  inventoryReceiptItems,
  inventoryReceipts,
  InventoryReceiptType,
  QualityInspectionOriginType,
  ReceiptStockKind,
  StockQualityStatus,
} from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { areReceiptIqcInspectionsCompleted } from '../iqc/iqc.query.js';
import { getReceiptShortageQtyByJobId } from '../ncrs/ncrs.query.js';
import {
  CONFIRMED_RECEIPT_STATUSES,
  createProductionReceiptForJob,
  generateReceiptCode,
  syncReceiptIqcStatus,
} from './inventory-receipts.write.js';

vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));
vi.mock('../iqc/iqc.query.js', () => ({
  areReceiptIqcInspectionsCompleted: vi.fn(),
}));
vi.mock('../ncrs/ncrs.query.js', () => ({
  getReceiptShortageQtyByJobId: vi.fn(),
}));

type Tx = Parameters<typeof generateReceiptCode>[0];

const jobId = 'job-id';
const userId = 'user-id';

describe('CONFIRMED_RECEIPT_STATUSES', () => {
  it('counts every status after confirm and up to POSTED, never DRAFT or CANCELLED', () => {
    expect([...CONFIRMED_RECEIPT_STATUSES].sort()).toEqual(
      [
        InventoryDocumentStatus.PENDING_IQC,
        InventoryDocumentStatus.IQC_COMPLETED,
        InventoryDocumentStatus.PENDING_RECEIPT,
        InventoryDocumentStatus.POSTED,
      ].sort(),
    );
  });
});

describe('generateReceiptCode', () => {
  it('asks the sequence for the year of the receipt date in Vietnam time', async () => {
    vi.mocked(generateDocumentCode).mockResolvedValue('PNK-2027-0001');
    const tx = {} as Tx;

    // 20:00 UTC ngày 31/12/2026 là 03:00 ngày 01/01/2027 giờ VN.
    const code = await generateReceiptCode(
      tx,
      new Date('2026-12-31T20:00:00Z'),
    );

    expect(code).toBe('PNK-2027-0001');
    expect(generateDocumentCode).toHaveBeenCalledWith(
      tx,
      DocumentType.INVENTORY_RECEIPT,
      2027,
    );
  });
});

describe('createProductionReceiptForJob', () => {
  let tx: {
    select: Mock;
    insert: Mock;
  };
  let insertValues: Mock;

  // Thứ tự `tx.select`: Job, rồi tổng SL phiếu PRODUCTION đã confirm.
  const arrange = (options: {
    job?: Record<string, unknown> | null;
    confirmedQuantity?: number;
    confirmedNgQty?: number;
    shortageQuantity?: number;
    shortageNgQty?: number;
  }) => {
    const job =
      options.job === null
        ? undefined
        : {
            itemId: 'item-id',
            quantity: 10,
            productionOrderId: 'production-order-id',
            unitId: 'unit-id',
            ...options.job,
          };
    tx.select
      .mockReturnValueOnce(chainable(job ? [job] : []))
      .mockReturnValueOnce(
        chainable([
          {
            okQty: options.confirmedQuantity ?? 0,
            ngQty: options.confirmedNgQty ?? 0,
          },
        ]),
      );
    vi.mocked(getReceiptShortageQtyByJobId).mockResolvedValue({
      okQty: options.shortageQuantity ?? 0,
      ngQty: options.shortageNgQty ?? 0,
    });
  };
  const insertedInto = (table: unknown) =>
    (tx.insert.mock.calls as unknown[][]).flatMap((call, position) =>
      call[0] === table
        ? [(insertValues.mock.calls[position] as unknown[])[0]]
        : [],
    );

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({
      now: new Date('2026-11-30T05:00:00Z'),
      toFake: ['Date'],
    });
    vi.mocked(generateDocumentCode).mockResolvedValue('PNK-2026-0009');
    insertValues = vi.fn((): unknown => chainable([{ id: 'new-receipt-id' }]));
    tx = {
      select: vi.fn(),
      insert: vi.fn(() => ({ values: insertValues })),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does nothing when the job does not exist', async () => {
    arrange({ job: null });

    await createProductionReceiptForJob(tx as unknown as Tx, jobId, userId);

    expect(tx.insert).not.toHaveBeenCalled();
    expect(generateDocumentCode).not.toHaveBeenCalled();
  });

  it('inserts a finished-goods PRODUCTION receipt at PENDING_RECEIPT for the full job quantity', async () => {
    arrange({});

    await createProductionReceiptForJob(tx as unknown as Tx, jobId, userId);

    expect(insertedInto(inventoryReceipts)).toEqual([
      {
        code: 'PNK-2026-0009',
        receiptType: InventoryReceiptType.PRODUCTION,
        stockKind: ReceiptStockKind.FINISHED_GOODS,
        receiptDate: new Date('2026-11-30T00:00:00Z'),
        productionJobId: jobId,
        productionOrderId: 'production-order-id',
        status: InventoryDocumentStatus.PENDING_RECEIPT,
        createdBy: userId,
        confirmedBy: userId,
        confirmedAt: new Date('2026-11-30T05:00:00Z'),
      },
    ]);
    expect(insertedInto(inventoryReceiptItems)).toEqual([
      [
        {
          receiptId: 'new-receipt-id',
          itemId: 'item-id',
          quantity: 10,
          qualityStatus: StockQualityStatus.OK,
          unitId: 'unit-id',
        },
      ],
    ]);
  });

  it('numbers the receipt with the year of today in Vietnam time', async () => {
    arrange({});

    await createProductionReceiptForJob(tx as unknown as Tx, jobId, userId);

    expect(generateDocumentCode).toHaveBeenCalledWith(
      tx,
      DocumentType.INVENTORY_RECEIPT,
      2026,
    );
  });

  it('receives only the part of the target not yet confirmed or counted short', async () => {
    arrange({ confirmedQuantity: 4, shortageQuantity: 1.5 });

    await createProductionReceiptForJob(tx as unknown as Tx, jobId, userId, {
      okQty: 8,
      ngQty: 0,
    });

    expect(insertedInto(inventoryReceiptItems)).toEqual([
      [expect.objectContaining({ quantity: 2.5 })],
    ]);
  });

  it('adds an NG line for the accepted NG quantity not yet received', async () => {
    arrange({ confirmedQuantity: 8, confirmedNgQty: 1 });

    await createProductionReceiptForJob(tx as unknown as Tx, jobId, userId, {
      okQty: 8,
      ngQty: 3,
    });

    expect(insertedInto(inventoryReceiptItems)).toEqual([
      [
        expect.objectContaining({
          quantity: 2,
          qualityStatus: StockQualityStatus.NG,
        }),
      ],
    ]);
  });

  it('subtracts the NG shortage counted at the warehouse from the NG target only', async () => {
    arrange({
      confirmedQuantity: 8,
      confirmedNgQty: 1,
      shortageNgQty: 2,
    });

    await createProductionReceiptForJob(tx as unknown as Tx, jobId, userId, {
      okQty: 8,
      ngQty: 3,
    });

    expect(tx.insert).not.toHaveBeenCalled();
  });

  it('is idempotent: no receipt when confirmed and short quantities already cover the job', async () => {
    arrange({ confirmedQuantity: 7, shortageQuantity: 3 });

    await createProductionReceiptForJob(tx as unknown as Tx, jobId, userId);

    expect(tx.insert).not.toHaveBeenCalled();
    expect(generateDocumentCode).not.toHaveBeenCalled();
  });

  it('rounds to 3 decimals so a floating-point leftover does not create a receipt', async () => {
    arrange({ confirmedQuantity: 0.1 + 0.2, shortageQuantity: 0 });

    await createProductionReceiptForJob(tx as unknown as Tx, jobId, userId, {
      okQty: 0.3,
      ngQty: 0,
    });

    expect(tx.insert).not.toHaveBeenCalled();
  });
});

describe('syncReceiptIqcStatus', () => {
  let tx: { select: Mock; update: Mock };
  let setValues: Mock;
  const receiptId = 'receipt-id';
  const receiptInspection = {
    originType: QualityInspectionOriginType.INVENTORY_RECEIPT,
    originId: receiptId,
  };

  const arrange = (
    receiptStatus: InventoryDocumentStatus | null,
    iqcCompleted = true,
  ) => {
    tx.select.mockReturnValue(
      chainable(receiptStatus ? [{ status: receiptStatus }] : []),
    );
    vi.mocked(areReceiptIqcInspectionsCompleted).mockResolvedValue(
      iqcCompleted,
    );
  };

  beforeEach(() => {
    vi.clearAllMocks();
    setValues = vi.fn((): unknown => chainable(undefined));
    tx = {
      select: vi.fn(),
      update: vi.fn(() => ({ set: setValues })),
    };
  });

  it.each([
    [{ originType: QualityInspectionOriginType.MANUAL, originId: 'x' }],
    [
      {
        originType: QualityInspectionOriginType.INVENTORY_RECEIPT,
        originId: null,
      },
    ],
  ])(
    'ignores an inspection not anchored on a receipt: %j',
    async (inspection) => {
      await syncReceiptIqcStatus(tx as unknown as Tx, inspection);

      expect(tx.select).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
    },
  );

  it('ignores an unknown receipt', async () => {
    arrange(null);

    await syncReceiptIqcStatus(tx as unknown as Tx, receiptInspection);

    expect(areReceiptIqcInspectionsCompleted).not.toHaveBeenCalled();
    expect(tx.update).not.toHaveBeenCalled();
  });

  it.each([
    InventoryDocumentStatus.DRAFT,
    InventoryDocumentStatus.PENDING_RECEIPT,
    InventoryDocumentStatus.POSTED,
    InventoryDocumentStatus.CANCELLED,
  ])('never moves a %s receipt', async (status) => {
    arrange(status);

    await syncReceiptIqcStatus(tx as unknown as Tx, receiptInspection);

    expect(areReceiptIqcInspectionsCompleted).not.toHaveBeenCalled();
    expect(tx.update).not.toHaveBeenCalled();
  });

  it('moves PENDING_IQC to IQC_COMPLETED once every IQC is completed', async () => {
    arrange(InventoryDocumentStatus.PENDING_IQC, true);

    await syncReceiptIqcStatus(tx as unknown as Tx, receiptInspection);

    expect(areReceiptIqcInspectionsCompleted).toHaveBeenCalledWith(
      tx,
      receiptId,
    );
    expect(tx.update).toHaveBeenCalledWith(inventoryReceipts);
    expect(setValues).toHaveBeenCalledWith({
      status: InventoryDocumentStatus.IQC_COMPLETED,
    });
  });

  it('moves IQC_COMPLETED back to PENDING_IQC when an IQC is confirmed again', async () => {
    arrange(InventoryDocumentStatus.IQC_COMPLETED, false);

    await syncReceiptIqcStatus(tx as unknown as Tx, receiptInspection);

    expect(setValues).toHaveBeenCalledWith({
      status: InventoryDocumentStatus.PENDING_IQC,
    });
  });

  it.each([
    [InventoryDocumentStatus.PENDING_IQC, false],
    [InventoryDocumentStatus.IQC_COMPLETED, true],
  ])(
    'writes nothing when %s is already right (all completed: %s)',
    async (status, completed) => {
      arrange(status, completed);

      await syncReceiptIqcStatus(tx as unknown as Tx, receiptInspection);

      expect(tx.update).not.toHaveBeenCalled();
    },
  );
});
