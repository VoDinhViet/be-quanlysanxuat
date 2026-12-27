import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  numeric,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { outboundOrders } from './outbound-orders.js';
import { items } from '../items/items.js';
import { orderItems } from '../orders/order-items.js';
import { productionJobs } from '../production/production-jobs.js';

export const outboundOrderItems = pgTable(
  'outbound_order_items',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    outboundOrderId: uuid('outbound_order_id')
      .notNull()
      .references(() => outboundOrders.id, { onDelete: 'cascade' }),
    orderItemId: uuid('order_item_id')
      .notNull()
      .references(() => orderItems.id, { onDelete: 'restrict' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    productionJobId: uuid('production_job_id').references(
      () => productionJobs.id,
      { onDelete: 'set null' },
    ),
    quantity: numeric('quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    ngQuantity: numeric('ng_quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    note: varchar('note', { length: 500 }),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('idx_outbound_order_items_outbound_order_id').on(
      table.outboundOrderId,
    ),
    index('idx_outbound_order_items_order_item_id').on(table.orderItemId),
    index('idx_outbound_order_items_item_id').on(table.itemId),
    index('idx_outbound_order_items_production_job_id').on(
      table.productionJobId,
    ),
    check(
      'chk_outbound_order_items_quantity',
      sql`quantity >= 0 AND ng_quantity >= 0 AND quantity + ng_quantity > 0`,
    ),
  ],
);

export type OutboundOrderItemSelect = typeof outboundOrderItems.$inferSelect;
