import { and, Column, eq, getTableColumns, gte, lt, sql } from 'drizzle-orm';

import type { Database } from '../../database/database.type.js';
import { inventoryTransactions } from '../../database/schemas/index.js';

export function productLedgerSubquery(db: Database, itemId: string) {
  return db
    .select({
      ...getTableColumns(inventoryTransactions),
      balanceAfter: sql<number>`sum(${inventoryTransactions.quantity}) over (
        order by ${inventoryTransactions.transactionDate},
                 ${inventoryTransactions.createdAt},
                 ${inventoryTransactions.id}
      )`
        .mapWith(Number)
        .as('balance_after'),
    })
    .from(inventoryTransactions)
    .where(eq(inventoryTransactions.itemId, itemId))
    .as('ledger');
}

export function productLedgerDateRangeCondition(
  transactionDate: Column,
  startDate?: Date,
  endDate?: Date,
) {
  return and(
    startDate ? gte(transactionDate, startDate) : undefined,
    endDate
      ? lt(transactionDate, new Date(endDate.getTime() + 24 * 60 * 60 * 1000))
      : undefined,
  );
}
