import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  numeric,
  pgTable,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { outsourcingOrderItems } from './outsourcing-order-items.js';
import { outsourcingReceipts } from './outsourcing-receipts.js';
import { items } from '../items/items.js';

export const outsourcingReceiptItems = pgTable(
  'outsourcing_receipt_items',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    outsourcingReceiptId: uuid('outsourcing_receipt_id')
      .notNull()
      .references(() => outsourcingReceipts.id, { onDelete: 'cascade' }),
    outsourcingOrderItemId: uuid('outsourcing_order_item_id')
      .notNull()
      .references(() => outsourcingOrderItems.id, { onDelete: 'restrict' }),
    itemCode: varchar('item_code', { length: 50 }).notNull(),
    itemName: varchar('item_name', { length: 255 }).notNull(),
    itemId: uuid('item_id').references(() => items.id, {
      onDelete: 'set null',
    }),
    quantity: numeric('quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    weight: numeric('weight', { precision: 18, scale: 4, mode: 'number' }),
    area: numeric('area', { precision: 18, scale: 4, mode: 'number' }),
    note: varchar('note', { length: 500 }),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('idx_outsourcing_receipt_items_outsourcing_receipt_id').on(
      table.outsourcingReceiptId,
    ),
    index('idx_outsourcing_receipt_items_outsourcing_order_item_id').on(
      table.outsourcingOrderItemId,
    ),
    index('idx_outsourcing_receipt_items_item_id').on(table.itemId),
    unique('uq_outsourcing_receipt_items_receipt_order_item').on(
      table.outsourcingReceiptId,
      table.outsourcingOrderItemId,
    ),
    check('chk_outsourcing_receipt_items_quantity_positive', sql`quantity > 0`),
    check(
      'chk_outsourcing_receipt_items_weight',
      sql`weight IS NULL OR weight >= 0`,
    ),
    check('chk_outsourcing_receipt_items_area', sql`area IS NULL OR area >= 0`),
  ],
);

export type OutsourcingReceiptItemSelect =
  typeof outsourcingReceiptItems.$inferSelect;
