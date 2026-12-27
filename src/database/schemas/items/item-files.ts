import { sql } from 'drizzle-orm';
import { index, pgTable, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

import { files } from '../core/files.js';
import { items } from './items.js';

export const itemFiles = pgTable(
  'item_files',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_item_files_item_id').on(table.itemId),
    index('idx_item_files_file_id').on(table.fileId),
    unique('uq_item_files_item_file').on(table.itemId, table.fileId),
  ],
);

export type ItemFileSelect = typeof itemFiles.$inferSelect;
