import { StockQualityStatus } from '../../database/schemas/index.js';

/** SL tách theo ngăn tồn: `okQty` vào ngăn OK, `ngQty` vào ngăn NG. */
export type QualityQuantities = { okQty: number; ngQty: number };

/** Mở cặp OK/NG thành từng dòng theo ngăn, bỏ ngăn không có SL (dòng chứng từ phải dương). */
export function qualityQuantitiesToLines({ okQty, ngQty }: QualityQuantities): {
  qualityStatus: StockQualityStatus;
  quantity: number;
}[] {
  return [
    { qualityStatus: StockQualityStatus.OK, quantity: okQty },
    { qualityStatus: StockQualityStatus.NG, quantity: ngQty },
  ].filter((line) => line.quantity > 0);
}
