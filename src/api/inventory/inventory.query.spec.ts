import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';

import { StockStatus } from './inventory.constant.js';
import { stockStatusCondition } from './inventory.query.js';

describe('stockStatusCondition', () => {
  const availableSql = () => sql<number>`available_quantity`;
  const render = (status: StockStatus) =>
    new PgDialect().sqlToQuery(stockStatusCondition(availableSql, status)).sql;

  it('treats SHORTAGE as a negative available quantity', () => {
    expect(render(StockStatus.SHORTAGE)).toBe('(available_quantity) < 0');
  });

  it('treats WARNING as zero up to, but not including, the minimum stock', () => {
    expect(render(StockStatus.WARNING)).toBe(
      '(available_quantity) >= 0 and (available_quantity) < "items"."min_stock"',
    );
  });

  it('treats NORMAL as reaching the minimum stock', () => {
    expect(render(StockStatus.NORMAL)).toBe(
      '(available_quantity) >= "items"."min_stock"',
    );
  });
});
