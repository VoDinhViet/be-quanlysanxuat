import { format } from 'date-fns';
import { type ExcelColumn } from '../../common/utils/excel.js';
import { vnZone } from '../../common/utils/time.js';
import { ProductionOrderStatus } from '../../database/schemas/index.js';

export interface ProductionOrderExport {
  code: string | null;
  orderCode: string;
  customerName: string | null;
  orderDate: Date;
  dueDate: Date | null;
  status: ProductionOrderStatus;
  note: string | null;
  productionOrderNote: string | null;
  creatorName: string | null;
  createdAt: Date;
}

const PRODUCTION_ORDER_STATUS_LABELS: Record<ProductionOrderStatus, string> = {
  [ProductionOrderStatus.PENDING]: 'Chờ duyệt',
  [ProductionOrderStatus.APPROVED]: 'Đã duyệt',
  [ProductionOrderStatus.COMPLETED]: 'Hoàn thành',
};

export const PRODUCTION_ORDER_EXPORT_COLUMNS: ExcelColumn<ProductionOrderExport>[] =
  [
    { header: 'Mã LSX', value: (row) => row.code },
    { header: 'Mã đơn hàng', value: (row) => row.orderCode },
    { header: 'Khách hàng', value: (row) => row.customerName, width: 25 },
    {
      header: 'Ngày đặt',
      value: (row) => format(row.orderDate, 'dd/MM/yyyy', { in: vnZone }),
    },
    {
      header: 'Ngày giao yêu cầu',
      value: (row) =>
        row.dueDate ? format(row.dueDate, 'dd/MM/yyyy', { in: vnZone }) : '',
    },
    {
      header: 'Trạng thái',
      value: (row) => PRODUCTION_ORDER_STATUS_LABELS[row.status],
    },
    { header: 'Ghi chú đơn hàng', value: (row) => row.note, width: 30 },
    {
      header: 'Ghi chú LSX',
      value: (row) => row.productionOrderNote,
      width: 30,
    },
    { header: 'Người tạo', value: (row) => row.creatorName },
    {
      header: 'Ngày tạo',
      value: (row) => format(row.createdAt, 'dd/MM/yyyy HH:mm', { in: vnZone }),
    },
  ];
