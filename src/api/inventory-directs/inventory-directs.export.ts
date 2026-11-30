import { type ExcelColumn } from '../../common/utils/excel';
import { StockStatus } from '../inventory/inventory.constant';

export interface InventoryDirectExport {
  code: string;
  name: string;
  unitName: string;
  onHand: number;
  reserved: number;
  bomDemand: number;
  available: number;
  minStock: number;
}

const STOCK_STATUS_LABELS: Record<StockStatus, string> = {
  [StockStatus.NORMAL]: 'Bình thường',
  [StockStatus.WARNING]: 'Cảnh báo',
  [StockStatus.SHORTAGE]: 'Thiếu',
};

// Cùng ngưỡng với `stockStatusCondition` và `resolveInventoryStatus` của FE (xem `StockStatus`).
function resolveStockStatus(
  inventoryDirect: InventoryDirectExport,
): StockStatus {
  if (inventoryDirect.available < 0) return StockStatus.SHORTAGE;

  return inventoryDirect.available < inventoryDirect.minStock
    ? StockStatus.WARNING
    : StockStatus.NORMAL;
}

export const INVENTORY_DIRECT_EXPORT_COLUMNS: ExcelColumn<InventoryDirectExport>[] =
  [
    { header: 'Mã vật tư', value: (direct) => direct.code },
    { header: 'Tên vật tư', value: (direct) => direct.name, width: 35 },
    { header: 'ĐVT', value: (direct) => direct.unitName },
    { header: 'Tồn thực tế', value: (direct) => direct.onHand },
    {
      header: 'Có thể xuất',
      value: (direct) => direct.onHand - direct.reserved,
    },
    { header: 'Đã giữ', value: (direct) => direct.reserved },
    { header: 'BOM', value: (direct) => direct.bomDemand },
    { header: 'Tồn khả dụng', value: (direct) => direct.available },
    { header: 'Min', value: (direct) => direct.minStock },
    {
      header: 'Trạng thái',
      value: (direct) => STOCK_STATUS_LABELS[resolveStockStatus(direct)],
    },
  ];
