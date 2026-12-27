import { sql } from 'drizzle-orm';
import {
  check,
  index,
  numeric,
  pgTable,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import {
  stockQualityStatusEnum,
  StockQualityStatus,
} from './inventory-balances.js';
import { inventoryAdjustments } from './inventory-adjustments.js';
import { items } from '../items/items.js';
import { units } from '../units/units.js';

export const inventoryAdjustmentItems = pgTable(
  'inventory_adjustment_items',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    adjustmentId: uuid('adjustment_id')
      .notNull()
      .references(() => inventoryAdjustments.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    unitId: uuid('unit_id')
      .notNull()
      .references(() => units.id, { onDelete: 'restrict' }),
    quantity: numeric('quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    qualityStatus: stockQualityStatusEnum('quality_status')
      .notNull()
      .default(StockQualityStatus.OK),
    note: varchar('note', { length: 500 }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('idx_inventory_adjustment_items_adjustment_id').on(
      table.adjustmentId,
    ),
    index('idx_inventory_adjustment_items_item_id').on(table.itemId),
    index('idx_inventory_adjustment_items_unit_id').on(table.unitId),
    unique('uq_inventory_adjustment_items_adjustment_item').on(
      table.adjustmentId,
      table.itemId,
      table.qualityStatus,
    ),
    check(
      'chk_inventory_adjustment_items_quantity_positive',
      sql`quantity > 0`,
    ),
  ],
);

export type InventoryAdjustmentItemSelect =
  typeof inventoryAdjustmentItems.$inferSelect;
