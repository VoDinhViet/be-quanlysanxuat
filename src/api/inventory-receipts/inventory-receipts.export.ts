import { format } from 'date-fns';

import { type ExcelColumn } from '../../common/utils/excel.js';
import { vnZone } from '../../common/utils/time.js';
import {
  InventoryDocumentStatus,
  InventoryReceiptType,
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

export const INVENTORY_RECEIPT_EXPORT_COLUMNS: ExcelColumn<InventoryReceiptExport>[] =
  [
    { header: 'Mã phiếu nhập', value: (receipt) => receipt.code, width: 20 },
    {
      header: 'Mã đơn đặt hàng NCC',
      value: (receipt) => receipt.purchaseOrderCodes.join(', '),
      width: 22,
    },
    {
      header: 'PO / Lý do',
      value: (receipt) => receipt.poOrReason,
      width: 35,
    },
    {
      header: 'Ngày nhập',
      value: (receipt) =>
        format(receipt.receiptDate, 'dd/MM/yyyy', { in: vnZone }),
    },
    {
      header: 'Loại phiếu',
      value: (receipt) => RECEIPT_TYPE_LABELS[receipt.receiptType],
      width: 22,
    },
    {
      header: 'Nhà cung cấp',
      value: (receipt) => receipt.supplierName,
      width: 30,
    },
    {
      header: 'Trạng thái',
      value: (receipt) => RECEIPT_STATUS_LABELS[receipt.status],
    },
  ];
