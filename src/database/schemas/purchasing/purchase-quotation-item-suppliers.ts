import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  numeric,
  pgTable,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { Currency, currencyEnum } from '../orders/orders.js';
import { suppliers } from '../suppliers/suppliers.js';
import { users } from '../identity-access/users.js';
import { purchaseQuotationItems } from './purchase-quotation-items.js';

export const purchaseQuotationItemSuppliers = pgTable(
  'purchase_quotation_item_suppliers',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    quotationItemId: uuid('quotation_item_id')
      .notNull()
      .references(() => purchaseQuotationItems.id, { onDelete: 'cascade' }),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    unitPrice: numeric('unit_price', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }),
    currency: currencyEnum('currency').notNull().default(Currency.VND),
    quotationUnit: varchar('quotation_unit', { length: 50 }),
    quotationQuantity: numeric('quotation_quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }),
    leadTimeDays: integer('lead_time_days'),
    note: varchar('note', { length: 500 }),
    selectedBy: uuid('selected_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    selectedAt: timestamp('selected_at'),
  },
  (table) => [
    index('idx_purchase_quotation_item_suppliers_quotation_item_id').on(
      table.quotationItemId,
    ),
    index('idx_purchase_quotation_item_suppliers_supplier_id').on(
      table.supplierId,
    ),

    index('idx_purchase_quotation_item_suppliers_selected_by').on(
      table.selectedBy,
    ),
    unique('uq_purchase_quotation_item_suppliers_item_supplier').on(
      table.quotationItemId,
      table.supplierId,
    ),
    uniqueIndex('uq_purchase_quotation_item_suppliers_winner_per_item')
      .on(table.quotationItemId)
      .where(sql`selected_at IS NOT NULL`),
    check(
      'chk_purchase_quotation_item_suppliers_unit_price',
      sql`unit_price IS NULL OR unit_price >= 0`,
    ),
    check(
      'chk_purchase_quotation_item_suppliers_quotation_unit',
      sql`(quotation_unit IS NULL AND quotation_quantity IS NULL) OR (quotation_unit IS NOT NULL AND quotation_quantity > 0)`,
    ),
  ],
);

export type PurchaseQuotationItemSupplierSelect =
  typeof purchaseQuotationItemSuppliers.$inferSelect;
