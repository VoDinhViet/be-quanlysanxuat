import { sql } from 'drizzle-orm';
import {
  index,
  numeric,
  pgEnum,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from '../identity-access/users.js';

export enum PurchaseQuotationStatus {
  DRAFT = 'DRAFT',
  PENDING_APPROVAL = 'PENDING_APPROVAL',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
  CANCELLED = 'CANCELLED',
}

export const purchaseQuotationStatusEnum = pgEnum('purchase_quotation_status', [
  PurchaseQuotationStatus.DRAFT,
  PurchaseQuotationStatus.PENDING_APPROVAL,
  PurchaseQuotationStatus.APPROVED,
  PurchaseQuotationStatus.REJECTED,
  PurchaseQuotationStatus.CANCELLED,
]);

export const purchaseQuotations = pgTable(
  'purchase_quotations',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    code: varchar('code', { length: 50 }).notNull().unique(),
    status: purchaseQuotationStatusEnum('status')
      .notNull()
      .default(PurchaseQuotationStatus.DRAFT),
    note: varchar('note', { length: 1000 }),
    exchangeRate: numeric('exchange_rate', {
      precision: 18,
      scale: 6,
      mode: 'number',
    }),
    sentBy: uuid('sent_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    sentAt: timestamp('sent_at'),
    approvedBy: uuid('approved_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    approvedAt: timestamp('approved_at'),
    cancelledBy: uuid('cancelled_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    cancelledAt: timestamp('cancelled_at'),
    cancellationReason: varchar('cancellation_reason', { length: 1000 }),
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
    index('idx_purchase_quotations_status').on(table.status),
    index('idx_purchase_quotations_created_by').on(table.createdBy),
    index('idx_purchase_quotations_sent_by').on(table.sentBy),
    index('idx_purchase_quotations_approved_by').on(table.approvedBy),
    index('idx_purchase_quotations_cancelled_by').on(table.cancelledBy),
  ],
);

export type PurchaseQuotationSelect = typeof purchaseQuotations.$inferSelect;
