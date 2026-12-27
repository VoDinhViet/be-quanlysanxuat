import { sql } from 'drizzle-orm';
import { index, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';

import { files } from '../core/files.js';
import { orders } from './orders.js';

export const orderFiles = pgTable(
  'order_files',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_order_files_order_id').on(table.orderId),
    index('idx_order_files_file_id').on(table.fileId),
  ],
);
