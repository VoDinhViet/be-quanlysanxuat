import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  numeric,
  pgEnum,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { users } from '../identity-access/users.js';
import { items } from './items.js';
import { productOperations } from './product-operations.js';

export enum SuppliedByParty {
  PURCHASED = 'PURCHASED',
  PARTNER = 'PARTNER',
}

export const suppliedByPartyEnum = pgEnum('supplied_by_party', [
  SuppliedByParty.PURCHASED,
  SuppliedByParty.PARTNER,
]);

export const bomLines = pgTable(
  'bom_lines',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    productId: uuid('product_id')
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    quantity: numeric('quantity', {
      precision: 18,
      scale: 6,
      mode: 'number',
    }).notNull(),
    productOperationId: uuid('product_operation_id'),
    suppliedBy: suppliedByPartyEnum('supplied_by'),
    note: varchar('note', { length: 1000 }),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),

    deletedAt: timestamp('deleted_at'),
    deletedBy: uuid('deleted_by').references(() => users.id, {
      onDelete: 'set null',
    }),
  },
  (table) => [
    index('idx_bom_lines_product_id').on(table.productId),
    index('idx_bom_lines_item_id').on(table.itemId),
    index('idx_bom_lines_product_operation_id').on(table.productOperationId),
    index('idx_bom_lines_created_by').on(table.createdBy),
    foreignKey({
      columns: [table.productOperationId, table.productId],
      foreignColumns: [productOperations.id, productOperations.productId],
      name: 'fk_bom_lines_product_operation_id_product',
    }),
    check('chk_bom_lines_quantity_positive', sql`quantity > 0`),
    check('chk_bom_lines_not_self', sql`product_id <> item_id`),
    uniqueIndex('uq_bom_lines_product_item_no_operation')
      .on(table.productId, table.itemId)
      .where(sql`product_operation_id IS NULL AND deleted_at IS NULL`),
    uniqueIndex('uq_bom_lines_product_item_operation')
      .on(table.productId, table.itemId, table.productOperationId)
      .where(sql`product_operation_id IS NOT NULL AND deleted_at IS NULL`),
  ],
);

export type BomLineSelect = typeof bomLines.$inferSelect;
