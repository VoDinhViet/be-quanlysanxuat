import { index, pgTable, unique, uuid } from 'drizzle-orm/pg-core';

import { files } from '../core/files.js';
import { items } from './items.js';
import { createdAtColumn, idColumn } from '../_shared/columns.js';

/**
 * Join table onto the `files` registry, same shape as `supplier_files`/`order_files`. It
 * deliberately stores nothing but the link: url/filename/mimetype/size live on `files`, so
 * attachments get magic-byte validation and orphan sweeping for free instead of being a second,
 * weaker file registry. No `updatedAt` — a link row is only ever inserted or deleted, never
 * mutated.
 */
export const itemFiles = pgTable(
  'item_files',
  {
    ...idColumn,
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    ...createdAtColumn,
  },
  (table) => [
    index('idx_item_files_item_id').on(table.itemId),
    index('idx_item_files_file_id').on(table.fileId),
    unique('uq_item_files_item_file').on(table.itemId, table.fileId),
  ],
);

export type ItemFileSelect = typeof itemFiles.$inferSelect;
