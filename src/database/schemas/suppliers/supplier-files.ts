import { sql } from 'drizzle-orm';
import { index, pgTable, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

import { files } from '../core/files.js';
import { suppliers } from './suppliers.js';

export const supplierFiles = pgTable(
  'supplier_files',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_supplier_files_supplier_id').on(table.supplierId),
    index('idx_supplier_files_file_id').on(table.fileId),
    unique('uq_supplier_files_supplier_file').on(
      table.supplierId,
      table.fileId,
    ),
  ],
);

export type SupplierFileSelect = typeof supplierFiles.$inferSelect;
