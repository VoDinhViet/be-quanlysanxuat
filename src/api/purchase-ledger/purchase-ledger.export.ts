import { format } from 'date-fns';
import {
  type ExcelColumn,
  getDecimalNumFmt,
} from '../../common/utils/excel.js';
import { vnZone } from '../../common/utils/time.js';
import { PurchaseLedgerStatus } from './purchase-ledger.constant.js';

export interface PurchaseLedgerExport {
  requestCode: string;
  itemCode: string;
  itemName: string;
  unitName: string;
  supplierName: string | null;
  buyerPoNo: string | null;
  requestNote: string | null;
  quantity: number;
  quotedQuantity?: number;
  orderedQuantity: number;
  receivedQuantity: number;
  status: PurchaseLedgerStatus;
  neededDate: Date;
  note: string | null;
  createdAt: Date;
}

const PURCHASE_LEDGER_STATUS_LABELS: Record<PurchaseLedgerStatus, string> = {
  [PurchaseLedgerStatus.WAITING_TO_PURCHASE]: 'Chờ mua',
  [PurchaseLedgerStatus.QUOTING]: 'Đang báo giá',
  [PurchaseLedgerStatus.ORDERED]: 'Đã đặt hàng',
  [PurchaseLedgerStatus.RECEIVING]: 'Nhập một phần',
  [PurchaseLedgerStatus.COMPLETED]: 'Hoàn tất',
};

export const PURCHASE_LEDGER_EXPORT_COLUMNS: ExcelColumn<PurchaseLedgerExport>[] =
  [
    { header: 'Mã đề xuất', value: (row) => row.requestCode },
    { header: 'Mã vật tư', value: (row) => row.itemCode },
    { header: 'Tên vật tư', value: (row) => row.itemName, width: 30 },
    { header: 'Đơn vị tính', value: (row) => row.unitName },
    {
      header: 'PO liên quan / Lý do',
      value: (row) => row.buyerPoNo ?? row.requestNote,
      width: 30,
    },
    {
      header: 'SL cần mua',
      value: (row) => row.quantity,
      numFmt: getDecimalNumFmt,
    },
    {
      header: 'SL đặt mua',
      value: (row) => row.orderedQuantity,
      numFmt: getDecimalNumFmt,
    },
    {
      header: 'SL đã nhập kho',
      value: (row) => row.receivedQuantity,
      numFmt: getDecimalNumFmt,
    },
    {
      header: 'Trạng thái',
      value: (row) => PURCHASE_LEDGER_STATUS_LABELS[row.status],
    },
    {
      header: 'Ngày cần',
      value: (row) => format(row.neededDate, 'dd/MM/yyyy', { in: vnZone }),
    },
    { header: 'Ghi chú', value: (row) => row.note, width: 30 },
    {
      header: 'Ngày tạo',
      value: (row) => format(row.createdAt, 'dd/MM/yyyy HH:mm', { in: vnZone }),
    },
    { header: 'Nhà cung cấp', value: (row) => row.supplierName, width: 30 },
  ];
