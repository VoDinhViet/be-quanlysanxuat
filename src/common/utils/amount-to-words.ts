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

const GROUP_SCALE_WORDS = ['', 'nghìn', 'triệu'];

const CURRENCY_UNIT_WORDS: Record<Currency, string> = {
  [Currency.VND]: 'đồng',
  [Currency.USD]: 'đô la Mỹ',
};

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

function readFraction(fractionDigits: string): string {
  const leadingZeros =
    fractionDigits.length - fractionDigits.replace(/^0+/, '').length;
  const leadingZeroWords = Array<string>(leadingZeros).fill(DIGIT_WORDS[0]);

  return [...leadingZeroWords, readInteger(Number(fractionDigits))].join(' ');
}

export function amountToWords(amount: number, currency: Currency): string {
  const decimals = moneyDecimals(currency);
  const absolute = roundDecimal(Math.abs(amount), decimals);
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
