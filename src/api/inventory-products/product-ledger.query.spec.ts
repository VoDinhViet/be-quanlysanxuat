import { PgDialect } from 'drizzle-orm/pg-core';

import { inventoryTransactions } from '../../database/schemas/index.js';
import { productLedgerDateRangeCondition } from './product-ledger.query.js';

describe('productLedgerDateRangeCondition', () => {
  const render = (startDate?: Date, endDate?: Date) => {
    const condition = productLedgerDateRangeCondition(
      inventoryTransactions.transactionDate,
      startDate,
      endDate,
    );
    return condition ? new PgDialect().sqlToQuery(condition) : undefined;
  };

  it('adds no condition without a date range', () => {
    expect(render()).toBeUndefined();
  });

  it('includes the start day', () => {
    const rendered = render(new Date('2026-11-01T00:00:00.000Z'));

    expect(rendered?.sql).toContain('>=');
    expect(rendered?.params).toEqual(['2026-11-01T00:00:00.000Z']);
  });

  it('excludes the day after the end day so the end day is kept whole', () => {
    const rendered = render(undefined, new Date('2026-11-30T00:00:00.000Z'));

    expect(rendered?.sql).toContain('<');
    expect(rendered?.sql).not.toContain('<=');
    expect(rendered?.params).toEqual(['2026-12-01T00:00:00.000Z']);
  });
});
