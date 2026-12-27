import { sql } from 'drizzle-orm';
import { index, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';

import { files } from '../core/files.js';
import { supplierReturns } from './supplier-returns.js';

export const supplierReturnFiles = pgTable(
  'supplier_return_files',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    supplierReturnId: uuid('supplier_return_id')
      .notNull()
      .references(() => supplierReturns.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_supplier_return_files_supplier_return_id').on(
      table.supplierReturnId,
    ),
    index('idx_supplier_return_files_file_id').on(table.fileId),
  ],
);

export type SupplierReturnFileSelect = typeof supplierReturnFiles.$inferSelect;
