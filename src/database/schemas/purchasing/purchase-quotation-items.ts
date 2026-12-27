import { sql } from 'drizzle-orm';
import { index, pgTable, unique, uuid } from 'drizzle-orm/pg-core';

import { items } from '../items/items.js';
import { purchaseQuotations } from './purchase-quotations.js';

export const purchaseQuotationItems = pgTable(
  'purchase_quotation_items',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    quotationId: uuid('quotation_id')
      .notNull()
      .references(() => purchaseQuotations.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
  },
  (table) => [
    index('idx_purchase_quotation_items_quotation_id').on(table.quotationId),
    index('idx_purchase_quotation_items_item_id').on(table.itemId),
    unique('uq_purchase_quotation_items_quotation_item').on(
      table.quotationId,
      table.itemId,
    ),
  ],
);

export type PurchaseQuotationItemSelect =
  typeof purchaseQuotationItems.$inferSelect;
