import { format } from 'date-fns';

import { type ExcelColumn } from '../../common/utils/excel.js';
import { vnZone } from '../../common/utils/time.js';
import {
  InventoryDocumentStatus,
  InventoryReceiptType,
  ReceiptStockKind,
} from '../../database/schemas/index.js';

export interface InventoryReceiptExport {
  code: string;
  purchaseOrderCodes: string[];
  poOrReason: string | null;
  receiptDate: Date;
  receiptType: InventoryReceiptType;
  supplierName: string | null;
  status: InventoryDocumentStatus;
}

const RECEIPT_TYPE_LABELS: Record<InventoryReceiptType, string> = {
  [InventoryReceiptType.PURCHASE]: 'Nhập mua hàng',
  [InventoryReceiptType.PRODUCTION]: 'Nhập từ sản xuất',
  [InventoryReceiptType.RETURN]: 'Nhập từ khách hàng',
  [InventoryReceiptType.OTHER]: 'Nhập từ khác',
};

const RECEIPT_STATUS_LABELS: Record<InventoryDocumentStatus, string> = {
  [InventoryDocumentStatus.DRAFT]: 'Nháp',
  [InventoryDocumentStatus.PENDING_RECEIPT]: 'Chờ nhập kho',
  [InventoryDocumentStatus.PENDING_IQC]: 'Chờ IQC',
  [InventoryDocumentStatus.IQC_COMPLETED]: 'Đã xong IQC',
  [InventoryDocumentStatus.POSTED]: 'Đã nhập kho',
  [InventoryDocumentStatus.CANCELLED]: 'Đã huỷ',
};

type ReceiptColumn = ExcelColumn<InventoryReceiptExport>;

const CODE_COLUMN: ReceiptColumn = {
  header: 'Mã phiếu nhập',
  value: (receipt) => receipt.code,
  width: 20,
};

const PO_OR_REASON_COLUMN: ReceiptColumn = {
  header: 'PO / Lý do',
  value: (receipt) => receipt.poOrReason,
  width: 35,
};

const RECEIPT_DATE_COLUMN: ReceiptColumn = {
  header: 'Ngày nhập',
  value: (receipt) => format(receipt.receiptDate, 'dd/MM/yyyy', { in: vnZone }),
};

const RECEIPT_TYPE_COLUMN: ReceiptColumn = {
  header: 'Loại phiếu',
  value: (receipt) => RECEIPT_TYPE_LABELS[receipt.receiptType],
  width: 22,
};

const STATUS_COLUMN: ReceiptColumn = {
  header: 'Trạng thái',
  value: (receipt) => RECEIPT_STATUS_LABELS[receipt.status],
};

export const SUPPLY_RECEIPT_EXPORT_COLUMNS: ReceiptColumn[] = [
  CODE_COLUMN,
  {
    header: 'Mã đơn đặt hàng NCC',
    value: (receipt) => receipt.purchaseOrderCodes.join(', '),
    width: 22,
  },
  PO_OR_REASON_COLUMN,
  RECEIPT_DATE_COLUMN,
  RECEIPT_TYPE_COLUMN,
  {
    header: 'Nhà cung cấp',
    value: (receipt) => receipt.supplierName,
    width: 30,
  },
  STATUS_COLUMN,
];

const PRODUCT_RECEIPT_EXPORT_COLUMNS: ReceiptColumn[] = [
  CODE_COLUMN,
  PO_OR_REASON_COLUMN,
  RECEIPT_DATE_COLUMN,
  RECEIPT_TYPE_COLUMN,
  STATUS_COLUMN,
];

export const RECEIPT_EXPORT_FILES: Record<
  ReceiptStockKind,
  { sheetName: string; filenamePrefix: string; columns: ReceiptColumn[] }
> = {
  [ReceiptStockKind.SUPPLY]: {
    sheetName: 'Phiếu nhập kho vật tư',
    filenamePrefix: 'inventory-receipts',
    columns: SUPPLY_RECEIPT_EXPORT_COLUMNS,
  },
  [ReceiptStockKind.PRODUCT]: {
    sheetName: 'Phiếu nhập kho thành phẩm',
    filenamePrefix: 'finished-goods-receipts',
    columns: PRODUCT_RECEIPT_EXPORT_COLUMNS,
  },
};
