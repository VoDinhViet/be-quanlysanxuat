import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { orders } from './orders.js';
import { items } from '../items/items.js';

export enum OrderItemStatus {
  NORMAL = 'NORMAL',
  CANCELLED = 'CANCELLED',
}

export const orderItemStatusEnum = pgEnum('order_item_status', [
  OrderItemStatus.NORMAL,
  OrderItemStatus.CANCELLED,
]);

export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    quantity: numeric('quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    unitPrice: numeric('unit_price', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    discountPercent: numeric('discount_percent', {
      precision: 7,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    lineTotal: numeric('line_total', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    note: varchar('note', { length: 500 }),
    status: orderItemStatusEnum('status')
      .notNull()
      .default(OrderItemStatus.NORMAL),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('idx_order_items_order_id').on(table.orderId),
    index('idx_order_items_item_id').on(table.itemId),
    check('chk_order_items_quantity_positive', sql`quantity > 0`),
    check(
      'chk_order_items_discount_percent_range',
      sql`discount_percent >= 0 AND discount_percent <= 100`,
    ),
  ],
);

export type OrderItemSelect = typeof orderItems.$inferSelect;
