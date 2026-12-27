import { sql } from 'drizzle-orm';
import {
  index,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { files } from '../core/files.js';
import { inventoryReceipts } from './inventory-receipts.js';

export const inventoryReceiptFiles = pgTable(
  'inventory_receipt_files',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    receiptId: uuid('receipt_id')
      .notNull()
      .references(() => inventoryReceipts.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_inventory_receipt_files_receipt_file').on(
      table.receiptId,
      table.fileId,
    ),
    index('idx_inventory_receipt_files_file_id').on(table.fileId),
  ],
);

export type InventoryReceiptFileSelect =
  typeof inventoryReceiptFiles.$inferSelect;
