import { StockQualityStatus } from '../../database/schemas/index.js';

export type QualityQuantities = { okQty: number; ngQty: number };

export function qualityQuantitiesToLines({ okQty, ngQty }: QualityQuantities): {
  qualityStatus: StockQualityStatus;
  quantity: number;
}[] {
  return [
    { qualityStatus: StockQualityStatus.OK, quantity: okQty },
    { qualityStatus: StockQualityStatus.NG, quantity: ngQty },
  ].filter((line) => line.quantity > 0);
}
