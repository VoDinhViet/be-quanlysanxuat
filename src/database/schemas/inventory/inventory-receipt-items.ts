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

import {
  stockQualityStatusEnum,
  StockQualityStatus,
} from './inventory-balances.js';
import { inventoryReceipts } from './inventory-receipts.js';
import { items } from '../items/items.js';
import { purchaseOrderItems } from '../purchasing/purchase-order-items.js';
import { units } from '../units/units.js';

export const inventoryReceiptItems = pgTable(
  'inventory_receipt_items',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => inventoryReceipts.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    purchaseOrderItemId: uuid('purchase_order_item_id').references(
      () => purchaseOrderItems.id,
      { onDelete: 'set null' },
    ),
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
    unitPrice: numeric('unit_price', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }),
    quotationQuantity: numeric('quotation_quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }),
    note: varchar('note', { length: 500 }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('idx_inventory_receipt_items_receipt_id').on(table.receiptId),
    index('idx_inventory_receipt_items_item_id').on(table.itemId),
    index('idx_inventory_receipt_items_purchase_order_item_id').on(
      table.purchaseOrderItemId,
    ),
    index('idx_inventory_receipt_items_unit_id').on(table.unitId),
    check('chk_inventory_receipt_items_quantity_positive', sql`quantity >= 0`),
    check(
      'chk_inventory_receipt_items_quotation_quantity',
      sql`quotation_quantity IS NULL OR quotation_quantity >= 0`,
    ),
    check(
      'chk_inventory_receipt_items_unit_price',
      sql`unit_price IS NULL OR unit_price >= 0`,
    ),
  ],
);

export type InventoryReceiptItemSelect =
  typeof inventoryReceiptItems.$inferSelect;
