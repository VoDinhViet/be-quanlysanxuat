import { Currency } from '../../database/schemas/index.js';

export function moneyDecimals(currency: Currency): number {
  return currency === Currency.VND ? 2 : 4;
}

export function roundDecimal(value: number, decimals = 4): number {
  const factor = 10 ** decimals;
  const scaled = Number((Math.abs(value) * factor).toPrecision(15));
  return (Math.sign(value) * Math.round(scaled)) / factor;
}

const numberFormatters = new Map<number, Intl.NumberFormat>();

export function formatDecimal(
  value: number,
  maximumFractionDigits = 4,
): string {
  if (!Number.isFinite(value)) return '0';
  const formatter =
    numberFormatters.get(maximumFractionDigits) ??
    new Intl.NumberFormat('vi-VN', { maximumFractionDigits });
  numberFormatters.set(maximumFractionDigits, formatter);
  return formatter.format(value);
}
