import { sql } from 'drizzle-orm';
import {
  index,
  numeric,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { inventoryReceiptItems } from './inventory-receipt-items.js';
import { users } from '../identity-access/users.js';

export const inventoryReceiptCorrections = pgTable(
  'inventory_receipt_corrections',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    inventoryReceiptItemId: uuid('inventory_receipt_item_id')
      .notNull()
      .references(() => inventoryReceiptItems.id, { onDelete: 'restrict' }),
    quantityDelta: numeric('quantity_delta', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    quotationQuantityDelta: numeric('quotation_quantity_delta', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }),
    reason: varchar('reason', { length: 500 }).notNull(),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_inventory_receipt_corrections_receipt_item_id').on(
      table.inventoryReceiptItemId,
    ),
    index('idx_inventory_receipt_corrections_created_by').on(table.createdBy),
  ],
);
