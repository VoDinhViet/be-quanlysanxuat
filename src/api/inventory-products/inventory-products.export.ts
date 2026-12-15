import { type ExcelColumn } from '../../common/utils/excel.js';
import { InventoryProductResDto } from './dto/inventory-product.res.dto.js';

export const INVENTORY_PRODUCT_EXPORT_COLUMNS: ExcelColumn<InventoryProductResDto>[] =
  [
    { header: 'Mã thành phẩm', value: (product) => product.code },
    { header: 'Tên thành phẩm', value: (product) => product.name, width: 35 },
    { header: 'Rev', value: (product) => product.revision },
    { header: 'ĐVT', value: (product) => product.unit.name },
    { header: 'Tồn thực tế', value: (product) => product.onHand },
    { header: 'Đã giữ', value: (product) => product.reserved },
    { header: 'BOM', value: (product) => product.bomDemand },
    { header: 'Tồn TP khả dụng', value: (product) => product.available },
  ];
