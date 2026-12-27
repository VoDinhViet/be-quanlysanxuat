import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  numeric,
  pgEnum,
  pgTable,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import {
  stockQualityStatusEnum,
  StockQualityStatus,
} from './inventory-balances.js';
import { items } from '../items/items.js';
import { orderItems } from '../orders/order-items.js';
import { users } from '../identity-access/users.js';

export enum InventoryTransactionType {
  RECEIPT = 'RECEIPT',
  ISSUE = 'ISSUE',
  TRANSFER_IN = 'TRANSFER_IN',
  TRANSFER_OUT = 'TRANSFER_OUT',
  PRODUCTION_IN = 'PRODUCTION_IN',
  PRODUCTION_OUT = 'PRODUCTION_OUT',
  ADJUSTMENT_IN = 'ADJUSTMENT_IN',
  ADJUSTMENT_OUT = 'ADJUSTMENT_OUT',
}

export const inventoryTransactionTypeEnum = pgEnum(
  'inventory_transaction_type',
  [
    InventoryTransactionType.RECEIPT,
    InventoryTransactionType.ISSUE,
    InventoryTransactionType.TRANSFER_IN,
    InventoryTransactionType.TRANSFER_OUT,
    InventoryTransactionType.PRODUCTION_IN,
    InventoryTransactionType.PRODUCTION_OUT,
    InventoryTransactionType.ADJUSTMENT_IN,
    InventoryTransactionType.ADJUSTMENT_OUT,
  ],
);

export enum InventoryReferenceType {
  INVENTORY_RECEIPT = 'INVENTORY_RECEIPT',
  INVENTORY_ISSUE = 'INVENTORY_ISSUE',
  INVENTORY_ADJUSTMENT = 'INVENTORY_ADJUSTMENT',
  SUPPLIER_RETURN = 'SUPPLIER_RETURN',
  OUTSOURCING_ORDER = 'OUTSOURCING_ORDER',
  OUTSOURCING_RECEIPT = 'OUTSOURCING_RECEIPT',
}

export const inventoryReferenceTypeEnum = pgEnum('inventory_reference_type', [
  InventoryReferenceType.INVENTORY_RECEIPT,
  InventoryReferenceType.INVENTORY_ISSUE,
  InventoryReferenceType.INVENTORY_ADJUSTMENT,
  InventoryReferenceType.SUPPLIER_RETURN,
  InventoryReferenceType.OUTSOURCING_ORDER,
  InventoryReferenceType.OUTSOURCING_RECEIPT,
]);

export const inventoryTransactions = pgTable(
  'inventory_transactions',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    type: inventoryTransactionTypeEnum('type').notNull(),
    quantity: numeric('quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    qualityStatus: stockQualityStatusEnum('quality_status')
      .notNull()
      .default(StockQualityStatus.OK),
    referenceType: inventoryReferenceTypeEnum('reference_type').notNull(),
    referenceId: uuid('reference_id').notNull(),
    orderItemId: uuid('order_item_id').references(() => orderItems.id, {
      onDelete: 'restrict',
    }),
    transactionDate: date('transaction_date', { mode: 'date' }).notNull(),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_inventory_transactions_item_id').on(table.itemId),
    index('idx_inventory_transactions_order_item_id').on(table.orderItemId),
    index('idx_inventory_transactions_type').on(table.type),
    index('idx_inventory_transactions_transaction_date').on(
      table.transactionDate,
    ),
    index('idx_inventory_transactions_reference').on(
      table.referenceType,
      table.referenceId,
    ),
    index('idx_inventory_transactions_created_by').on(table.createdBy),
    check(
      'chk_inventory_transactions_quantity_sign',
      sql`(type IN ('RECEIPT', 'TRANSFER_IN', 'PRODUCTION_IN', 'ADJUSTMENT_IN') AND quantity > 0)
          OR (type IN ('ISSUE', 'TRANSFER_OUT', 'PRODUCTION_OUT', 'ADJUSTMENT_OUT') AND quantity < 0)`,
    ),
  ],
);

export type InventoryTransactionSelect =
  typeof inventoryTransactions.$inferSelect;
