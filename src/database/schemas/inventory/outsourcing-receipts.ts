import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  pgEnum,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { suppliers } from '../suppliers/suppliers.js';
import { users } from '../identity-access/users.js';

export enum OutsourcingReceiptStatus {
  POSTED = 'POSTED',
  CANCELLED = 'CANCELLED',
}

export const outsourcingReceiptStatusEnum = pgEnum(
  'outsourcing_receipt_status',
  [OutsourcingReceiptStatus.POSTED, OutsourcingReceiptStatus.CANCELLED],
);

export const outsourcingReceipts = pgTable(
  'outsourcing_receipts',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    code: varchar('code', { length: 50 }).notNull().unique(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    receiptDate: date('receipt_date', { mode: 'date' }).notNull(),
    requiresIqc: boolean('requires_iqc').notNull().default(false),
    status: outsourcingReceiptStatusEnum('status')
      .notNull()
      .default(OutsourcingReceiptStatus.POSTED),
    note: varchar('note', { length: 1000 }),
    postedBy: uuid('posted_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    postedAt: timestamp('posted_at'),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('idx_outsourcing_receipts_supplier_id').on(table.supplierId),
    index('idx_outsourcing_receipts_status').on(table.status),
    index('idx_outsourcing_receipts_receipt_date').on(table.receiptDate),
    index('idx_outsourcing_receipts_created_by').on(table.createdBy),
  ],
);

export type OutsourcingReceiptSelect = typeof outsourcingReceipts.$inferSelect;
