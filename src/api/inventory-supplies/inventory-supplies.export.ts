import { type ExcelColumn } from '../../common/utils/excel.js';
import { StockStatus } from '../inventory/inventory.constant.js';

export interface InventorySupplyExport {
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
  inventorySupply: InventorySupplyExport,
): StockStatus {
  if (inventorySupply.available < 0) return StockStatus.SHORTAGE;

  return inventorySupply.available < inventorySupply.minStock
    ? StockStatus.WARNING
    : StockStatus.NORMAL;
}

export const INVENTORY_SUPPLY_EXPORT_COLUMNS: ExcelColumn<InventorySupplyExport>[] =
  [
    { header: 'Mã vật tư', value: (supply) => supply.code },
    { header: 'Tên vật tư', value: (supply) => supply.name, width: 35 },
    { header: 'ĐVT', value: (supply) => supply.unitName },
    { header: 'Tồn thực tế', value: (supply) => supply.onHand },
    {
      header: 'Có thể xuất',
      value: (supply) => supply.onHand - supply.reserved,
    },
    { header: 'Đã giữ', value: (supply) => supply.reserved },
    { header: 'BOM', value: (supply) => supply.bomDemand },
    { header: 'Tồn khả dụng', value: (supply) => supply.available },
    { header: 'Min', value: (supply) => supply.minStock },
    {
      header: 'Trạng thái',
      value: (supply) => STOCK_STATUS_LABELS[resolveStockStatus(supply)],
    },
  ];
