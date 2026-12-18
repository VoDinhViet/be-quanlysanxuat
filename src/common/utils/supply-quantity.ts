import { SuppliedByParty, UnitType } from '../../database/schemas/index.js';
import { roundDecimal } from './decimal.js';

/**
 * SL kế hoạch của vật tư: vật tư mua cộng `ngPercent` hao hụt rồi làm tròn xuống theo ĐVT (đếm
 * được về số nguyên, cân/đo/thể tích giữ 3 số lẻ); vật tư khách cấp giữ đúng SL gốc.
 *
 * Rules:
 * - Chỉ làm tròn khi `ngPercent > 0` và không bao giờ thấp hơn SL gốc, để NG = 0 giữ nguyên
 *   định mức lẻ (1,5 cái) thay vì cắt về 1.
 * - `suppliedBy` null (dòng cũ) tính như hàng mua, cùng `product-structure.query.ts`.
 * - `roundDecimal` gọt sai số dấu phẩy động trước khi cắt (109,99999999999 là 110).
 */
export function plannedSupplyQuantity(
  normQuantity: number,
  ngPercent: number,
  suppliedBy: SuppliedByParty | null,
  unitType: UnitType,
): number {
  if (suppliedBy === SuppliedByParty.PARTNER || ngPercent <= 0) {
    return normQuantity;
  }

  const scale = unitType === UnitType.QUANTITY ? 1 : 1000;
  const withNg = roundDecimal(normQuantity * (1 + ngPercent / 100) * scale, 6);

  return Math.max(normQuantity, Math.floor(withNg) / scale);
}
