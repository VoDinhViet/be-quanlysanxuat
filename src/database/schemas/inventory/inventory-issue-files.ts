import { index, pgTable, uuid } from 'drizzle-orm/pg-core';

import { files } from '../core/files.js';
import { inventoryIssues } from './inventory-issues.js';
import { createdAtColumn, idColumn } from '../_shared/columns.js';

/**
 * Ảnh/file bằng chứng lúc kho xác nhận xuất (`post`) một phiếu xuất kho — cùng khuôn
 * `supplier_return_files`. `fileId` dùng `restrict`: bằng chứng người lãnh đã nhận hàng, xoá
 * `files` không được kéo theo mất dấu vết.
 */
export const inventoryIssueFiles = pgTable(
  'inventory_issue_files',
  {
    ...idColumn,
    issueId: uuid('issue_id')
      .notNull()
      .references(() => inventoryIssues.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    ...createdAtColumn,
  },
  (table) => [
    index('idx_inventory_issue_files_issue_id').on(table.issueId),
    index('idx_inventory_issue_files_file_id').on(table.fileId),
  ],
);

export type InventoryIssueFileSelect = typeof inventoryIssueFiles.$inferSelect;
