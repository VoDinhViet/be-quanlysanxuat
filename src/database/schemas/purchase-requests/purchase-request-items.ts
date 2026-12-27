import { sql } from 'drizzle-orm';
import {
  check,
  index,
  numeric,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { items } from '../items/items.js';
import { users } from '../identity-access/users.js';
import { purchaseRequests } from './purchase-requests.js';

export const purchaseRequestItems = pgTable(
  'purchase_request_items',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    purchaseRequestId: uuid('purchase_request_id')
      .notNull()
      .references(() => purchaseRequests.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    quantity: numeric('quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    fromStockQty: numeric('from_stock_qty', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    note: varchar('note', { length: 500 }),
    cancelledBy: uuid('cancelled_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    cancelledAt: timestamp('cancelled_at'),
    cancellationReason: varchar('cancellation_reason', { length: 500 }),
  },
  (table) => [
    index('idx_purchase_request_items_purchase_request_id').on(
      table.purchaseRequestId,
    ),
    index('idx_purchase_request_items_item_id').on(table.itemId),
    index('idx_purchase_request_items_cancelled_by').on(table.cancelledBy),
    check('chk_purchase_request_items_quantity_positive', sql`quantity > 0`),
  ],
);

export type PurchaseRequestItemSelect =
  typeof purchaseRequestItems.$inferSelect;
