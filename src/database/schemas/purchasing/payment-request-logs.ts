import { sql } from 'drizzle-orm';
import {
  index,
  pgEnum,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { users } from '../identity-access/users.js';
import { paymentRequests } from './payment-requests.js';

export enum PaymentRequestLogAction {
  CREATED = 'CREATED',
  PAID = 'PAID',
  CANCELLED = 'CANCELLED',
  ADVANCE_PAYMENT_UPDATED = 'ADVANCE_PAYMENT_UPDATED',
  EXTRA_COST_UPDATED = 'EXTRA_COST_UPDATED',
  SENT = 'SENT',
  REJECTED = 'REJECTED',
  ITEMS_CHANGED = 'ITEMS_CHANGED',
}

export const paymentRequestLogActionEnum = pgEnum(
  'payment_request_log_action',
  [
    PaymentRequestLogAction.CREATED,
    PaymentRequestLogAction.PAID,
    PaymentRequestLogAction.CANCELLED,
    PaymentRequestLogAction.ADVANCE_PAYMENT_UPDATED,
    PaymentRequestLogAction.EXTRA_COST_UPDATED,
    PaymentRequestLogAction.SENT,
    PaymentRequestLogAction.REJECTED,
    PaymentRequestLogAction.ITEMS_CHANGED,
  ],
);

export const paymentRequestLogs = pgTable(
  'payment_request_logs',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    paymentRequestId: uuid('payment_request_id')
      .notNull()
      .references(() => paymentRequests.id, { onDelete: 'cascade' }),
    action: paymentRequestLogActionEnum('action').notNull(),
    content: varchar('content', { length: 1000 }).notNull(),
    performedBy: uuid('performed_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_payment_request_logs_payment_request_id').on(
      table.paymentRequestId,
    ),
    index('idx_payment_request_logs_performed_by').on(table.performedBy),
  ],
);

export type PaymentRequestLogSelect = typeof paymentRequestLogs.$inferSelect;
