import { index, pgTable, unique, uuid } from 'drizzle-orm/pg-core';

import { files } from '../core/files.js';
import { suppliers } from './suppliers.js';
import { createdAtColumn, idColumn } from '../_shared/columns.js';

/**
 * Join table onto the `files` registry, same shape as `order_files`/`qc_files`. It
 * deliberately stores nothing but the link: url/filename/mimetype/size live on `files`, so
 * attachments get magic-byte validation and orphan sweeping for free instead of being a second,
 * weaker file registry. No `updatedAt` — a link row is only ever inserted or deleted, never
 * mutated.
 */
export const supplierFiles = pgTable(
  'supplier_files',
  {
    ...idColumn,
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    ...createdAtColumn,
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
