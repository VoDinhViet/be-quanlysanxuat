import { INVENTORY_SUPPLY_EXPORT_COLUMNS } from './inventory-supplies.export.js';

describe('INVENTORY_SUPPLY_EXPORT_COLUMNS', () => {
  const inventorySupply = {
    code: 'VT-1',
    name: 'Vật tư 1',
    unitName: 'Cái',
    onHand: 20,
    reserved: 5,
    bomDemand: 3,
    available: 12,
    minStock: 10,
  };
  const cellsOf = (overrides: Partial<typeof inventorySupply> = {}) =>
    Object.fromEntries(
      INVENTORY_SUPPLY_EXPORT_COLUMNS.map((column) => [
        column.header,
        column.value({ ...inventorySupply, ...overrides }),
      ]),
    );

  it('keeps the column order of the stock screen', () => {
    expect(INVENTORY_SUPPLY_EXPORT_COLUMNS.map(({ header }) => header)).toEqual(
      [
        'Mã vật tư',
        'Tên vật tư',
        'ĐVT',
        'Tồn thực tế',
        'Có thể xuất',
        'Đã giữ',
        'BOM',
        'Tồn khả dụng',
        'Min',
        'Trạng thái',
      ],
    );
  });

  it('writes the stock figures and derives the quantity that can be issued as on hand minus reserved', () => {
    expect(cellsOf()).toMatchObject({
      'Mã vật tư': 'VT-1',
      'Tên vật tư': 'Vật tư 1',
      ĐVT: 'Cái',
      'Tồn thực tế': 20,
      'Có thể xuất': 15,
      'Đã giữ': 5,
      BOM: 3,
      'Tồn khả dụng': 12,
      Min: 10,
    });
  });

  it.each([
    [-0.001, 'Thiếu'],
    [0, 'Cảnh báo'],
    [9.999, 'Cảnh báo'],
    [10, 'Bình thường'],
    [50, 'Bình thường'],
  ])(
    'labels available %d as %s against a minimum of 10',
    (available, label) => {
      expect(cellsOf({ available })['Trạng thái']).toBe(label);
    },
  );

  it('labels an item without a minimum as normal while available is not negative', () => {
    expect(cellsOf({ available: 0, minStock: 0 })['Trạng thái']).toBe(
      'Bình thường',
    );
    expect(cellsOf({ available: -1, minStock: 0 })['Trạng thái']).toBe('Thiếu');
  });
});
