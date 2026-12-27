import { sql } from 'drizzle-orm';
import {
  index,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { files } from '../core/files.js';
import { ncrs } from './ncrs.js';

export const ncrFiles = pgTable(
  'ncr_files',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    ncrId: uuid('ncr_id')
      .notNull()
      .references(() => ncrs.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_ncr_files_ncr_file').on(table.ncrId, table.fileId),
    index('idx_ncr_files_file_id').on(table.fileId),
  ],
);

export type NcrFileSelect = typeof ncrFiles.$inferSelect;
