import {
  INVENTORY_IMPORT_TEMPLATE_COLUMNS,
  parseActualQuantity,
  roundQuantity,
} from './inventory-supply.import.js';

describe('parseActualQuantity', () => {
  it.each([
    ['0', 0],
    ['12', 12],
    ['1.5', 1.5],
    ['1,5', 1.5],
    ['0.125', 0.125],
    ['  7  ', 7],
    ['999999999999', 999999999999],
  ])('accepts %j as %d', (raw, expected) => {
    expect(parseActualQuantity(raw)).toBe(expected);
  });

  it.each([
    [''],
    ['   '],
    ['-1'],
    ['abc'],
    ['1.2345'],
    ['1.'],
    ['.5'],
    ['1.000,5'],
    ['1,000.5'],
    ['1 000'],
    ['1e3'],
    ['1.5.5'],
    ['1000000000000'],
  ])('rejects %j', (raw) => {
    expect(parseActualQuantity(raw)).toBeNull();
  });

  it('reads a single dot as a decimal point, not a thousands separator', () => {
    expect(parseActualQuantity('1.000')).toBe(1);
  });
});

describe('roundQuantity', () => {
  it('rounds to 3 decimals so floating point noise does not become a difference', () => {
    expect(roundQuantity(0.1 + 0.2)).toBe(0.3);
    expect(roundQuantity(10.0004)).toBe(10);
    expect(roundQuantity(-2.6666)).toBe(-2.667);
  });
});

describe('INVENTORY_IMPORT_TEMPLATE_COLUMNS', () => {
  const templateRow = {
    code: 'VT-1',
    revision: 'A',
    name: 'Vật tư 1',
    unitName: 'Cái',
    onHand: 12.5,
  };

  it('keeps the header order the web uses to recognise the template', () => {
    expect(
      INVENTORY_IMPORT_TEMPLATE_COLUMNS.map(({ header }) => header),
    ).toEqual([
      'Mã vật tư',
      'Phiên bản',
      'Tên vật tư',
      'ĐVT',
      'Tồn hiện tại',
      'Tồn thực tế',
      'Ghi chú',
    ]);
  });

  it('fills the item and current balance and leaves the actual quantity and note empty', () => {
    expect(
      INVENTORY_IMPORT_TEMPLATE_COLUMNS.map((column) =>
        column.value(templateRow),
      ),
    ).toEqual(['VT-1', 'A', 'Vật tư 1', 'Cái', 12.5, null, null]);
  });
});
