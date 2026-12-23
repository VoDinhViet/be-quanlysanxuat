import { SuppliedByParty, UnitType } from '../../database/schemas/index.js';
import { roundDecimal } from './decimal.js';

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
