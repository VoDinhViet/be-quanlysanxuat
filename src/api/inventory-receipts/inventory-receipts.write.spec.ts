import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence';
import {
  InventoryDocumentStatus,
  inventoryReceiptItems,
  inventoryReceipts,
  InventoryReceiptType,
  QualityInspectionOriginType,
  ReceiptStockKind,
} from '../../database/schemas';
import { chainable } from '../../test-utils/chainable-mock';
import { areReceiptIqcInspectionsCompleted } from '../iqc/iqc.query';
import { getReceiptShortageQtyByJobId } from '../ncrs/ncrs.query';
import {
  CONFIRMED_RECEIPT_STATUSES,
  createProductionReceiptForJob,
  generateReceiptCode,
  syncReceiptIqcStatus,
} from './inventory-receipts.write';

jest.mock('../../common/utils/document-sequence', () => ({
  ...jest.requireActual<object>('../../common/utils/document-sequence'),
  generateDocumentCode: jest.fn(),
}));
jest.mock('../iqc/iqc.query', () => ({
  areReceiptIqcInspectionsCompleted: jest.fn(),
}));
jest.mock('../ncrs/ncrs.query', () => ({
  getReceiptShortageQtyByJobId: jest.fn(),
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
    jest.mocked(generateDocumentCode).mockResolvedValue('PNK-2027-0001');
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
    select: jest.Mock;
    insert: jest.Mock;
  };
  let insertValues: jest.Mock;

  // Thứ tự `tx.select`: Job, rồi tổng SL phiếu PRODUCTION đã confirm.
  const arrange = (options: {
    job?: Record<string, unknown> | null;
    confirmedQuantity?: number;
    shortageQuantity?: number;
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
        chainable([{ total: options.confirmedQuantity ?? 0 }]),
      );
    jest
      .mocked(getReceiptShortageQtyByJobId)
      .mockResolvedValue(options.shortageQuantity ?? 0);
  };
  const insertedInto = (table: unknown) =>
    (tx.insert.mock.calls as unknown[][]).flatMap((call, position) =>
      call[0] === table
        ? [(insertValues.mock.calls[position] as unknown[])[0]]
        : [],
    );

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({
      now: new Date('2026-11-30T05:00:00Z'),
      doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval'],
    });
    jest.mocked(generateDocumentCode).mockResolvedValue('PNK-2026-0009');
    insertValues = jest.fn((): unknown =>
      chainable([{ id: 'new-receipt-id' }]),
    );
    tx = {
      select: jest.fn(),
      insert: jest.fn(() => ({ values: insertValues })),
    };
  });

  afterEach(() => {
    jest.useRealTimers();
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
      {
        receiptId: 'new-receipt-id',
        itemId: 'item-id',
        quantity: 10,
        unitId: 'unit-id',
      },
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

    await createProductionReceiptForJob(tx as unknown as Tx, jobId, userId, 8);

    expect(insertedInto(inventoryReceiptItems)).toEqual([
      expect.objectContaining({ quantity: 2.5 }),
    ]);
  });

  it('is idempotent: no receipt when confirmed and short quantities already cover the job', async () => {
    arrange({ confirmedQuantity: 7, shortageQuantity: 3 });

    await createProductionReceiptForJob(tx as unknown as Tx, jobId, userId);

    expect(tx.insert).not.toHaveBeenCalled();
    expect(generateDocumentCode).not.toHaveBeenCalled();
  });

  it('rounds to 3 decimals so a floating-point leftover does not create a receipt', async () => {
    arrange({ confirmedQuantity: 0.1 + 0.2, shortageQuantity: 0 });

    await createProductionReceiptForJob(
      tx as unknown as Tx,
      jobId,
      userId,
      0.3,
    );

    expect(tx.insert).not.toHaveBeenCalled();
  });
});

describe('syncReceiptIqcStatus', () => {
  let tx: { select: jest.Mock; update: jest.Mock };
  let setValues: jest.Mock;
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
    jest
      .mocked(areReceiptIqcInspectionsCompleted)
      .mockResolvedValue(iqcCompleted);
  };

  beforeEach(() => {
    jest.clearAllMocks();
    setValues = jest.fn((): unknown => chainable(undefined));
    tx = {
      select: jest.fn(),
      update: jest.fn(() => ({ set: setValues })),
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
