import { sql } from 'drizzle-orm';
import {
  check,
  index,
  numeric,
  pgTable,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { purchaseRequestItems } from '../purchase-requests/purchase-request-items.js';
import { purchaseOrders } from './purchase-orders.js';
import { purchaseQuotationItemSuppliers } from './purchase-quotation-item-suppliers.js';

export const purchaseOrderItems = pgTable(
  'purchase_order_items',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    purchaseOrderId: uuid('purchase_order_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    purchaseRequestItemId: uuid('purchase_request_item_id')
      .notNull()
      .references(() => purchaseRequestItems.id, { onDelete: 'restrict' }),
    quotationItemSupplierId: uuid('quotation_item_supplier_id').references(
      () => purchaseQuotationItemSuppliers.id,
      { onDelete: 'set null' },
    ),
    quantity: numeric('quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    originalQuantity: numeric('original_quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }),
    unitPrice: numeric('unit_price', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }),
    vatPercent: numeric('vat_percent', {
      precision: 7,
      scale: 4,
      mode: 'number',
    }).notNull(),
    quotationUnit: varchar('quotation_unit', { length: 50 }),
    quotationQuantity: numeric('quotation_quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }),
    quantityAdjustmentReason: varchar('quantity_adjustment_reason', {
      length: 500,
    }),
    note: varchar('note', { length: 500 }),
  },
  (table) => [
    index('idx_purchase_order_items_purchase_order_id').on(
      table.purchaseOrderId,
    ),
    index('idx_purchase_order_items_purchase_request_item_id').on(
      table.purchaseRequestItemId,
    ),
    index('idx_purchase_order_items_quotation_item_supplier_id').on(
      table.quotationItemSupplierId,
    ),

    check('chk_purchase_order_items_quantity_positive', sql`quantity > 0`),
    check(
      'chk_purchase_order_items_vat_percent',
      sql`vat_percent >= 0 AND vat_percent <= 100`,
    ),
    check(
      'chk_purchase_order_items_quotation_unit',
      sql`(quotation_unit IS NULL AND quotation_quantity IS NULL) OR (quotation_unit IS NOT NULL AND quotation_quantity > 0)`,
    ),
    check(
      'chk_purchase_order_items_unit_price',
      sql`unit_price IS NULL OR unit_price >= 0`,
    ),
  ],
);

export type PurchaseOrderItemSelect = typeof purchaseOrderItems.$inferSelect;
