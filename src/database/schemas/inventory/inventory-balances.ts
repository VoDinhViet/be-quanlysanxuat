import { sql } from 'drizzle-orm';
import {
  check,
  numeric,
  pgEnum,
  pgTable,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { items } from '../items/items.js';

export enum StockQualityStatus {
  OK = 'OK',
  NG = 'NG',
}

export const stockQualityStatusEnum = pgEnum('stock_quality_status', [
  StockQualityStatus.OK,
  StockQualityStatus.NG,
]);

export const inventoryBalances = pgTable(
  'inventory_balances',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    qualityStatus: stockQualityStatusEnum('quality_status')
      .notNull()
      .default(StockQualityStatus.OK),
    quantity: numeric('quantity', { precision: 18, scale: 4, mode: 'number' })
      .notNull()
      .default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    unique('uq_inventory_balances_item_quality_status').on(
      table.itemId,
      table.qualityStatus,
    ),
    check('chk_inventory_balances_quantity_non_negative', sql`quantity >= 0`),
  ],
);

export type InventoryBalanceSelect = typeof inventoryBalances.$inferSelect;
