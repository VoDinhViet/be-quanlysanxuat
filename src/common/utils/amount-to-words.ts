import { Currency } from '../../database/schemas/index.js';
import { moneyDecimals, roundDecimal } from './decimal.js';

const DIGIT_WORDS = [
  'không',
  'một',
  'hai',
  'ba',
  'bốn',
  'năm',
  'sáu',
  'bảy',
  'tám',
  'chín',
];

// Tên nhóm lặp theo chu kỳ 3: "", "nghìn", "triệu", rồi cứ mỗi 3 nhóm lại nối thêm "tỷ"
// ("tỷ", "nghìn tỷ", "triệu tỷ", "tỷ tỷ", ...).
const GROUP_SCALE_WORDS = ['', 'nghìn', 'triệu'];

const CURRENCY_UNIT_WORDS: Record<Currency, string> = {
  [Currency.VND]: 'đồng',
  [Currency.USD]: 'đô la Mỹ',
};

/** Đọc một nhóm 3 chữ số (0-999). Nhóm cao nhất khác 0 (`isLeadingGroup`) đọc rút gọn, 5 đọc
 * "năm"; các nhóm sau đọc đủ, 5 đọc "không trăm linh năm". */
function readDigitGroup(value: number, isLeadingGroup: boolean): string {
  const hundreds = Math.floor(value / 100);
  const tens = Math.floor((value % 100) / 10);
  const ones = value % 10;
  const words: string[] = [];

  if (hundreds > 0) {
    words.push(`${DIGIT_WORDS[hundreds]} trăm`);
  } else if (!isLeadingGroup) {
    words.push('không trăm');
  }

  if (tens === 0) {
    if (ones > 0) {
      const needsLinh = hundreds > 0 || !isLeadingGroup;
      words.push(needsLinh ? `linh ${DIGIT_WORDS[ones]}` : DIGIT_WORDS[ones]);
    }
  } else if (tens === 1) {
    words.push('mười');
    if (ones === 5) words.push('lăm');
    else if (ones > 0) words.push(DIGIT_WORDS[ones]);
  } else {
    words.push(`${DIGIT_WORDS[tens]} mươi`);
    if (ones === 1) words.push('mốt');
    else if (ones === 4) words.push('tư');
    else if (ones === 5) words.push('lăm');
    else if (ones > 0) words.push(DIGIT_WORDS[ones]);
  }

  return words.join(' ');
}

function readGroupScale(groupIndex: number): string {
  const billionWords = Array<string>(Math.floor(groupIndex / 3)).fill('tỷ');
  return [GROUP_SCALE_WORDS[groupIndex % 3], ...billionWords]
    .filter(Boolean)
    .join(' ');
}

/** Đọc số nguyên không âm, từ nhóm cao xuống thấp; 0 đọc "không". */
function readInteger(value: number): string {
  if (value === 0) return DIGIT_WORDS[0];

  const groups: number[] = [];
  for (
    let remaining = value;
    remaining > 0;
    remaining = Math.floor(remaining / 1000)
  ) {
    groups.push(remaining % 1000);
  }

  const words: string[] = [];
  for (let groupIndex = groups.length - 1; groupIndex >= 0; groupIndex--) {
    const group = groups[groupIndex];
    if (group === 0) continue;

    const isLeadingGroup = words.length === 0;
    words.push(
      readDigitGroup(group, isLeadingGroup),
      readGroupScale(groupIndex),
    );
  }

  return words.filter(Boolean).join(' ');
}

/** Phần sau dấu phẩy: mỗi số 0 đứng đầu đọc "không", phần còn lại đọc như một số nguyên
 * ("05" đọc "không năm", "5678" đọc "năm nghìn sáu trăm bảy mươi tám"). */
function readFraction(fractionDigits: string): string {
  const leadingZeros =
    fractionDigits.length - fractionDigits.replace(/^0+/, '').length;
  const leadingZeroWords = Array<string>(leadingZeros).fill(DIGIT_WORDS[0]);

  return [...leadingZeroWords, readInteger(Number(fractionDigits))].join(' ');
}

/** Đọc số tiền thành chữ cho dòng "Bằng chữ" trên chứng từ: làm tròn theo số lẻ của tiền tệ
 * (VND 2, USD 4), số tròn kết thúc bằng "chẵn.", số có phần lẻ đọc sau chữ "phẩy".
 * Cùng quy tắc với `amount-to-words.ts` ở web để màn hình và phiếu in đọc giống nhau.
 *
 * Ví dụ: `1500000` VND đọc "Một triệu năm trăm nghìn đồng chẵn.";
 * `1234.5678` USD đọc "Một nghìn hai trăm ba mươi tư phẩy năm nghìn sáu trăm bảy mươi tám đô la Mỹ." */
export function amountToWords(amount: number, currency: Currency): string {
  const decimals = moneyDecimals(currency);
  const absolute = roundDecimal(Math.abs(amount), decimals);
  // Tách phần nguyên và phần lẻ từ chuỗi `toFixed`, tránh sai số khi trừ số thực.
  const [integerDigits, fractionDigits = ''] = absolute
    .toFixed(decimals)
    .split('.');
  const significantFraction = fractionDigits.replace(/0+$/, '');

  const words = [readInteger(Number(integerDigits))];
  if (significantFraction) {
    words.push('phẩy', readFraction(significantFraction));
  }
  words.push(CURRENCY_UNIT_WORDS[currency]);

  const sentence = words.join(' ');
  const ending = significantFraction ? '.' : ' chẵn.';
  const isNegative = amount < 0 && absolute > 0;

  return isNegative
    ? `Âm ${sentence}${ending}`
    : `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}${ending}`;
}
