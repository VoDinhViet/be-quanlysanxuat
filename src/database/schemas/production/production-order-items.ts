import { sql } from 'drizzle-orm';
import {
  check,
  index,
  numeric,
  pgTable,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import { orderItems } from '../orders/order-items.js';
import { items } from '../items/items.js';
import { productionOrders } from './production-orders.js';

export const productionOrderItems = pgTable(
  'production_order_items',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    productionOrderId: uuid('production_order_id')
      .notNull()
      .references(() => productionOrders.id, { onDelete: 'cascade' }),
    orderItemId: uuid('order_item_id')
      .notNull()
      .unique()
      .references(() => orderItems.id, { onDelete: 'restrict' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    quantity: numeric('quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    ngPercent: numeric('ng_percent', {
      precision: 7,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    ngQuantity: numeric('ng_quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }),
    orderQty: numeric('order_qty', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    onHandQty: numeric('on_hand_qty', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    availableQty: numeric('available_qty', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    fromStockQty: numeric('from_stock_qty', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('idx_production_order_items_production_order_id').on(
      table.productionOrderId,
    ),
    index('idx_production_order_items_item_id').on(table.itemId),
    check('chk_production_order_items_quantity', sql`quantity >= 0`),
    check(
      'chk_production_order_items_ng_percent',
      sql`ng_percent BETWEEN 0 AND 100`,
    ),
    check(
      'chk_production_order_items_ng_quantity',
      sql`ng_quantity IS NULL OR (ng_quantity >= 0 AND ng_percent = 0)`,
    ),
  ],
);

export type ProductionOrderItemSelect =
  typeof productionOrderItems.$inferSelect;
