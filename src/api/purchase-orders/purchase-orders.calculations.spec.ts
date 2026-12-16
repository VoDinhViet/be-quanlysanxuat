import { vi } from 'vitest';

import type { Database } from '../../database/database.type.js';
import { Currency } from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import {
  calculatePurchaseOrderAmounts,
  getBilledQuotationQuantityByPurchaseOrderItemId,
} from './purchase-orders.query.js';

type AmountsInput = Parameters<typeof calculatePurchaseOrderAmounts>[0];

const amountsInput = (overrides: Partial<AmountsInput> = {}): AmountsInput => ({
  currency: Currency.VND,
  items: [],
  otherCost: 0,
  advancePaymentAmount: 0,
  ...overrides,
});

describe('calculatePurchaseOrderAmounts', () => {
  it('is all zero for an order with no line', () => {
    expect(calculatePurchaseOrderAmounts(amountsInput())).toEqual({
      subtotal: 0,
      items: [],
      vatByRate: [],
      vatAmount: 0,
      totalAmount: 0,
      balanceDue: 0,
    });
  });

  it('sums quantity x price over the lines', () => {
    const amounts = calculatePurchaseOrderAmounts(
      amountsInput({
        items: [
          { quantity: 10, unitPrice: 1000, vatPercent: 0 },
          { quantity: 2.5, unitPrice: 400, vatPercent: 0 },
        ],
      }),
    );

    expect(amounts.subtotal).toBe(11000);
  });

  it('bills the quotation quantity instead of the ordered quantity when the line has one', () => {
    const amounts = calculatePurchaseOrderAmounts(
      amountsInput({
        items: [
          { quantity: 100, unitPrice: 50, quotationQuantity: 4, vatPercent: 0 },
        ],
      }),
    );

    expect(amounts.subtotal).toBe(200);
  });

  it('bills a quotation quantity of 0 as 0 rather than falling back to the ordered quantity', () => {
    const amounts = calculatePurchaseOrderAmounts(
      amountsInput({
        items: [
          { quantity: 100, unitPrice: 50, quotationQuantity: 0, vatPercent: 0 },
        ],
      }),
    );

    expect(amounts.subtotal).toBe(0);
  });

  it('counts a line with no unit price as 0', () => {
    const amounts = calculatePurchaseOrderAmounts(
      amountsInput({
        items: [
          { quantity: 10, unitPrice: null, vatPercent: 0 },
          { quantity: 1, unitPrice: 300, vatPercent: 0 },
        ],
      }),
    );

    expect(amounts.subtotal).toBe(300);
  });

  it('adds VAT on the goods only and then the other cost', () => {
    const amounts = calculatePurchaseOrderAmounts(
      amountsInput({
        items: [{ quantity: 10, unitPrice: 1000, vatPercent: 10 }],
        otherCost: 500,
      }),
    );

    expect(amounts).toMatchObject({
      subtotal: 10000,
      vatAmount: 1000,
      totalAmount: 11500,
    });
  });

  it('rounds VAT to two decimals', () => {
    const amounts = calculatePurchaseOrderAmounts(
      amountsInput({
        items: [{ quantity: 1, unitPrice: 333, vatPercent: 7.5 }],
      }),
    );

    expect(amounts.vatAmount).toBe(24.98);
  });

  it('subtracts the advance payment from the balance due', () => {
    const amounts = calculatePurchaseOrderAmounts(
      amountsInput({
        items: [{ quantity: 10, unitPrice: 1000, vatPercent: 0 }],
        advancePaymentAmount: 4000,
      }),
    );

    expect(amounts).toMatchObject({ totalAmount: 10000, balanceDue: 6000 });
  });

  it('never lets the balance due go below 0 when an early close shrinks the total under the advance', () => {
    const amounts = calculatePurchaseOrderAmounts(
      amountsInput({
        items: [{ quantity: 1, unitPrice: 1000, vatPercent: 0 }],
        advancePaymentAmount: 5000,
      }),
    );

    expect(amounts.balanceDue).toBe(0);
  });
});

describe('getBilledQuotationQuantityByPurchaseOrderItemId', () => {
  const receiptLine = (overrides: Record<string, unknown> = {}) => ({
    receiptItemId: 'receipt-item-1',
    purchaseOrderItemId: 'order-line-1',
    quantity: 10,
    quotationQuantity: null,
    orderedQuantity: 10,
    orderedQuotationQuantity: 2,
    ...overrides,
  });
  const stubSelects = (
    receiptLines: unknown[],
    returnedLines: unknown[] = [],
  ) =>
    ({
      select: vi
        .fn()
        .mockReturnValueOnce(chainable(receiptLines))
        .mockReturnValueOnce(chainable(returnedLines)),
    }) as unknown as Database;

  it('returns an empty map without querying when there are no order lines', async () => {
    const select = vi.fn();

    const billed = await getBilledQuotationQuantityByPurchaseOrderItemId(
      { select } as unknown as Database,
      [],
    );

    expect(billed.size).toBe(0);
    expect(select).not.toHaveBeenCalled();
  });

  it('takes the quotation quantity written on the receipt line', async () => {
    const db = stubSelects([receiptLine({ quotationQuantity: 1.5 })]);

    const billed = await getBilledQuotationQuantityByPurchaseOrderItemId(db, [
      'order-line-1',
    ]);

    expect(billed.get('order-line-1')).toBe(1.5);
  });

  it('derives the quotation quantity from the ordered ratio when the receipt line has none', async () => {
    // Nhận 5 trên 10 đặt, SL báo giá đặt là 2: 5 x 2 / 10 = 1.
    const db = stubSelects([receiptLine({ quantity: 5 })]);

    const billed = await getBilledQuotationQuantityByPurchaseOrderItemId(db, [
      'order-line-1',
    ]);

    expect(billed.get('order-line-1')).toBe(1);
  });

  it('removes the share of the receipt line returned to the supplier', async () => {
    const db = stubSelects(
      [receiptLine({ quotationQuantity: 2 })],
      [{ receiptItemId: 'receipt-item-1', returned: 4 }],
    );

    const billed = await getBilledQuotationQuantityByPurchaseOrderItemId(db, [
      'order-line-1',
    ]);

    // Trả 4 trên 10 nhận: còn 60% của 2.
    expect(billed.get('order-line-1')).toBe(1.2);
  });

  it('bills nothing for a receipt line returned in full', async () => {
    const db = stubSelects(
      [receiptLine({ quotationQuantity: 2 })],
      [{ receiptItemId: 'receipt-item-1', returned: 10 }],
    );

    const billed = await getBilledQuotationQuantityByPurchaseOrderItemId(db, [
      'order-line-1',
    ]);

    expect(billed.get('order-line-1')).toBe(0);
  });

  it('adds up several receipt lines of one order line and rounds to four decimals', async () => {
    const db = stubSelects([
      receiptLine({
        receiptItemId: 'receipt-item-1',
        quotationQuantity: 0.33333,
      }),
      receiptLine({
        receiptItemId: 'receipt-item-2',
        quotationQuantity: 0.33333,
      }),
    ]);

    const billed = await getBilledQuotationQuantityByPurchaseOrderItemId(db, [
      'order-line-1',
    ]);

    expect(billed.get('order-line-1')).toBe(0.6667);
  });

  it('skips a receipt line that points at no order line', async () => {
    const db = stubSelects([receiptLine({ purchaseOrderItemId: null })]);

    const billed = await getBilledQuotationQuantityByPurchaseOrderItemId(db, [
      'order-line-1',
    ]);

    expect(billed.size).toBe(0);
  });
});
