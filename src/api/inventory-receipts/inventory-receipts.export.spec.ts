import {
  InventoryDocumentStatus,
  InventoryReceiptType,
} from '../../database/schemas/index.js';
import {
  INVENTORY_RECEIPT_EXPORT_COLUMNS,
  InventoryReceiptExport,
} from './inventory-receipts.export.js';

const receiptExport = (
  overrides: Partial<InventoryReceiptExport> = {},
): InventoryReceiptExport => ({
  code: 'PNK-2026-0001',
  purchaseOrderCodes: ['DMH-2026-0001', 'DMH-2026-0002'],
  poOrReason: 'PO-KH-01',
  // 20:00 UTC ngày 30/11 là 03:00 ngày 01/12 giờ VN.
  receiptDate: new Date('2026-11-30T20:00:00Z'),
  receiptType: InventoryReceiptType.PURCHASE,
  supplierName: 'Công ty A',
  status: InventoryDocumentStatus.POSTED,
  ...overrides,
});

const cellOf = (header: string, receipt: InventoryReceiptExport) => {
  const column = INVENTORY_RECEIPT_EXPORT_COLUMNS.find(
    (exportColumn) => exportColumn.header === header,
  );
  if (!column) {
    throw new Error(`no export column "${header}"`);
  }
  return column.value(receipt);
};

describe('INVENTORY_RECEIPT_EXPORT_COLUMNS', () => {
  it('keeps the column order of the sheet', () => {
    expect(
      INVENTORY_RECEIPT_EXPORT_COLUMNS.map((column) => column.header),
    ).toEqual([
      'Mã phiếu nhập',
      'Mã đơn đặt hàng NCC',
      'PO / Lý do',
      'Ngày nhập',
      'Loại phiếu',
      'Nhà cung cấp',
      'Trạng thái',
    ]);
  });

  it('joins the purchase order codes of a receipt with a comma', () => {
    expect(cellOf('Mã đơn đặt hàng NCC', receiptExport())).toBe(
      'DMH-2026-0001, DMH-2026-0002',
    );
    expect(
      cellOf('Mã đơn đặt hàng NCC', receiptExport({ purchaseOrderCodes: [] })),
    ).toBe('');
  });

  it('formats the receipt date in Vietnam time', () => {
    expect(cellOf('Ngày nhập', receiptExport())).toBe('01/12/2026');
  });

  it('passes through the code, source and supplier, keeping null as null', () => {
    const receipt = receiptExport({ poOrReason: null, supplierName: null });

    expect(cellOf('Mã phiếu nhập', receipt)).toBe('PNK-2026-0001');
    expect(cellOf('PO / Lý do', receipt)).toBeNull();
    expect(cellOf('Nhà cung cấp', receipt)).toBeNull();
  });

  it.each([
    [InventoryReceiptType.PURCHASE, 'Nhập mua hàng'],
    [InventoryReceiptType.PRODUCTION, 'Nhập từ sản xuất'],
    [InventoryReceiptType.RETURN, 'Nhập từ khách hàng'],
    [InventoryReceiptType.OTHER, 'Nhập từ khác'],
  ])('labels receipt type %s as "%s"', (receiptType, label) => {
    expect(cellOf('Loại phiếu', receiptExport({ receiptType }))).toBe(label);
  });

  it.each([
    [InventoryDocumentStatus.DRAFT, 'Nháp'],
    [InventoryDocumentStatus.PENDING_RECEIPT, 'Chờ nhập kho'],
    [InventoryDocumentStatus.PENDING_IQC, 'Chờ IQC'],
    [InventoryDocumentStatus.IQC_COMPLETED, 'Đã xong IQC'],
    [InventoryDocumentStatus.POSTED, 'Đã nhập kho'],
    [InventoryDocumentStatus.CANCELLED, 'Đã huỷ'],
  ])('labels status %s as "%s"', (status, label) => {
    expect(cellOf('Trạng thái', receiptExport({ status }))).toBe(label);
  });
});
