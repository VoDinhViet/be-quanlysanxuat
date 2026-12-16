import { index, pgTable, uuid } from 'drizzle-orm/pg-core';

import { files } from '../core/files.js';
import { orders } from './orders.js';
import { createdAtColumn, idColumn } from '../_shared/columns.js';

/**
 * 1-many with orders: the "tài liệu đính kèm" panel. Each row is a link to a `files` registry
 * row, never a bare URL. Replace-all on update — same shape as `supplier_files`.
 */
export const orderFiles = pgTable(
  'order_files',
  {
    ...idColumn,
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    ...createdAtColumn,
  },
  (table) => [
    index('idx_order_files_order_id').on(table.orderId),
    index('idx_order_files_file_id').on(table.fileId),
  ],
);
