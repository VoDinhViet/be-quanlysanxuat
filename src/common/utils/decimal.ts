import { Currency } from '../../database/schemas/index.js';

/** Số lẻ của tiền theo loại tiền tệ (VĐ11.7); đây là chỗ duy nhất phân biệt VND với USD. */
export function moneyDecimals(currency: Currency): number {
  return currency === Currency.VND ? 2 : 4;
}

/** Số lượng và % giữ 4 số lẻ; tiền VND truyền 2, định mức BOM và hệ số truyền 6. */
export function roundDecimal(value: number, decimals = 4): number {
  const factor = 10 ** decimals;
  // Cắt còn 15 chữ số có nghĩa để bỏ sai số dấu phẩy động, nên 1,005 làm tròn lên như `numeric` của Postgres.
  const scaled = Number((Math.abs(value) * factor).toPrecision(15));
  return (Math.sign(value) * Math.round(scaled)) / factor;
}

const numberFormatters = new Map<number, Intl.NumberFormat>();

/** Định dạng kiểu Việt Nam, bỏ số 0 thừa (VD `185.000.000`, `1.025,1234`). */
export function formatDecimal(
  value: number,
  maximumFractionDigits = 4,
): string {
  if (!Number.isFinite(value)) return '0';
  // Tạo `Intl.NumberFormat` tốn kém, mà PDF và export gọi hàm này nhiều lần mỗi dòng.
  const formatter =
    numberFormatters.get(maximumFractionDigits) ??
    new Intl.NumberFormat('vi-VN', { maximumFractionDigits });
  numberFormatters.set(maximumFractionDigits, formatter);
  return formatter.format(value);
}
