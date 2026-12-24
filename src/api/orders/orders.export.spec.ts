import {
  ORDER_ITEM_TRACKING_COLUMNS,
  ORDER_TRACKING_FIRST_DATA_ROW,
  OrderItemTracking,
} from './orders.export.js';

const tracking = (
  overrides: Partial<OrderItemTracking> = {},
): OrderItemTracking => ({
  itemCode: 'SP0001',
  buyerPoNo: 'PO-1',
  partnerCode: 'KH01',
  partnerName: 'Khách thử',
  itemName: 'Sản phẩm thử',
  unitName: 'Cái',
  orderedQuantity: 3,
  unitPriceVnd: 1000,
  exchangeRate: 1,
  discountPercent: 0,
  lineTotalVnd: 3000,
  orderDate: new Date('2026-11-30T00:00:00Z'),
  dueDate: new Date('2026-12-30T00:00:00Z'),
  isFullyDelivered: false,
  invoiceNumbers: null,
  latestInvoiceDate: null,
  note: null,
  ...overrides,
});

const [
  numberColumn,
  itemCodeColumn,
  buyerPoColumn,
  partnerCodeColumn,
  partnerNameColumn,
  itemNameColumn,
  unitColumn,
  quantityColumn,
  unitPriceColumn,
  lineTotalColumn,
  orderDateColumn,
  dueDateColumn,
  deliveryStatusColumn,
  invoiceStatusColumn,
  invoiceNumbersColumn,
  invoiceDateColumn,
  noteColumn,
] = ORDER_ITEM_TRACKING_COLUMNS;

describe('ORDER_ITEM_TRACKING_COLUMNS', () => {
  it('has the 17 columns A..Q of the template', () => {
    expect(ORDER_ITEM_TRACKING_COLUMNS).toHaveLength(17);
  });

  it('numbers the lines from 1 starting at the first data row', () => {
    expect(numberColumn.value(tracking(), ORDER_TRACKING_FIRST_DATA_ROW)).toBe(
      1,
    );
    expect(
      numberColumn.value(tracking(), ORDER_TRACKING_FIRST_DATA_ROW + 4),
    ).toBe(5);
  });

  it('maps the plain fields to their columns', () => {
    const line = tracking({ note: 'ghi chú', invoiceNumbers: 'HD1, HD2' });

    expect(
      [
        itemCodeColumn,
        buyerPoColumn,
        partnerCodeColumn,
        partnerNameColumn,
        itemNameColumn,
        unitColumn,
        orderDateColumn,
        dueDateColumn,
        invoiceStatusColumn,
        invoiceNumbersColumn,
        invoiceDateColumn,
        noteColumn,
      ].map((column) => column.value(line, 5)),
    ).toEqual([
      'SP0001',
      'PO-1',
      'KH01',
      'Khách thử',
      'Sản phẩm thử',
      'Cái',
      line.orderDate,
      line.dueDate,
      'Đã xuất',
      'HD1, HD2',
      null,
      'ghi chú',
    ]);
  });

  it.each([
    [true, 'Đã giao hàng'],
    [false, 'Chưa giao hàng'],
  ] as const)(
    'labels a line with isFullyDelivered=%s as "%s"',
    (isFullyDelivered, label) => {
      expect(
        deliveryStatusColumn.value(tracking({ isFullyDelivered }), 5),
      ).toBe(label);
    },
  );

  describe('line total cell', () => {
    it('writes a formula with the stored result for a VND order', () => {
      expect(lineTotalColumn.value(tracking(), 7)).toEqual({
        formula: 'H7*I7',
        result: 3000,
      });
    });

    it('adds the line discount to the formula', () => {
      expect(
        lineTotalColumn.value(
          tracking({ discountPercent: 10, lineTotalVnd: 2700 }),
          7,
        ),
      ).toEqual({ formula: 'H7*I7*(1-10/100)', result: 2700 });
    });

    it('writes the plain amount for a foreign currency order', () => {
      expect(
        lineTotalColumn.value(
          tracking({ exchangeRate: 25000, lineTotalVnd: 75000000 }),
          7,
        ),
      ).toBe(75000000);
    });
  });

  describe('number formats', () => {
    it('keeps the template format for whole numbers', () => {
      const wholeLine = tracking();

      expect(quantityColumn.numFmtOf?.(wholeLine)).toBeUndefined();
      expect(unitPriceColumn.numFmtOf?.(wholeLine)).toBeUndefined();
      expect(lineTotalColumn.numFmtOf?.(wholeLine)).toBeUndefined();
    });

    it('shows fractions for a fractional quantity, price and line total', () => {
      const fractionalLine = tracking({
        orderedQuantity: 2.5,
        unitPriceVnd: 0.3333,
        lineTotalVnd: 0.8333,
      });

      expect(quantityColumn.numFmtOf?.(fractionalLine)).toBe('#,##0.####');
      expect(unitPriceColumn.numFmtOf?.(fractionalLine)).toBe('#,##0.## _₫');
      expect(lineTotalColumn.numFmtOf?.(fractionalLine)).toBe('#,##0.## _₫');
    });
  });
});
