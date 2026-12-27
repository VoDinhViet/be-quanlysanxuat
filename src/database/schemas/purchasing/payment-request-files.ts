import { sql } from 'drizzle-orm';
import {
  index,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { files } from '../core/files.js';
import { paymentRequests } from './payment-requests.js';

export const paymentRequestFiles = pgTable(
  'payment_request_files',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    paymentRequestId: uuid('payment_request_id')
      .notNull()
      .references(() => paymentRequests.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_payment_request_files_request_file').on(
      table.paymentRequestId,
      table.fileId,
    ),
    index('idx_payment_request_files_file_id').on(table.fileId),
  ],
);

export type PaymentRequestFileSelect = typeof paymentRequestFiles.$inferSelect;
