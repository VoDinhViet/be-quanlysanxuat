import { sql } from 'drizzle-orm';
import { index, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';

import { files } from '../core/files.js';
import { inventoryIssues } from './inventory-issues.js';

export const inventoryIssueFiles = pgTable(
  'inventory_issue_files',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    issueId: uuid('issue_id')
      .notNull()
      .references(() => inventoryIssues.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_inventory_issue_files_issue_id').on(table.issueId),
    index('idx_inventory_issue_files_file_id').on(table.fileId),
  ],
);

export type InventoryIssueFileSelect = typeof inventoryIssueFiles.$inferSelect;
