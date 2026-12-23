import { vi, type Mock } from 'vitest';

import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import {
  InventoryDocumentStatus,
  inventoryReceipts,
  QualityInspectionOriginType,
} from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { areReceiptIqcInspectionsCompleted } from '../iqc/iqc.query.js';
import {
  CONFIRMED_RECEIPT_STATUSES,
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

type Tx = Parameters<typeof generateReceiptCode>[0];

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
