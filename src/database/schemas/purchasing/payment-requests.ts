import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  numeric,
  pgEnum,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { users } from '../identity-access/users.js';
import { Currency, currencyEnum } from '../orders/orders.js';
import { suppliers } from '../suppliers/suppliers.js';
import { purchaseOrders } from './purchase-orders.js';

export enum PaymentRequestStatus {
  DRAFT = 'DRAFT',
  PENDING = 'PENDING',
  REJECTED = 'REJECTED',
  PAID = 'PAID',
  CANCELLED = 'CANCELLED',
}

export const paymentRequestStatusEnum = pgEnum('payment_request_status', [
  PaymentRequestStatus.DRAFT,
  PaymentRequestStatus.PENDING,
  PaymentRequestStatus.REJECTED,
  PaymentRequestStatus.PAID,
  PaymentRequestStatus.CANCELLED,
]);

export const paymentRequests = pgTable(
  'payment_requests',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    code: varchar('code', { length: 50 }).notNull().unique(),
    purchaseOrderId: uuid('purchase_order_id').references(
      () => purchaseOrders.id,
      { onDelete: 'restrict' },
    ),
    supplierId: uuid('supplier_id').references(() => suppliers.id, {
      onDelete: 'restrict',
    }),
    currency: currencyEnum('currency').notNull().default(Currency.VND),
    exchangeRate: numeric('exchange_rate', {
      precision: 18,
      scale: 6,
      mode: 'number',
    })
      .notNull()
      .default(1),
    requestedAmount: numeric('request_value', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    advancePaymentAmount: numeric('advance_payment_amount', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    extraCost: numeric('extra_cost', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    extraCostNote: varchar('extra_cost_note', { length: 1000 }),
    dueDate: date('due_date', { mode: 'date' }).notNull(),
    status: paymentRequestStatusEnum('status')
      .notNull()
      .default(PaymentRequestStatus.DRAFT),
    sentBy: uuid('sent_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    sentAt: timestamp('sent_at'),
    rejectedBy: uuid('rejected_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    rejectedAt: timestamp('rejected_at'),
    rejectionReason: varchar('rejection_reason', { length: 1000 }),
    paidBy: uuid('paid_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    paidAt: timestamp('paid_at'),
    cancelledBy: uuid('cancelled_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    cancelledAt: timestamp('cancelled_at'),
    cancellationReason: varchar('cancellation_reason', { length: 1000 }),
    supplierInvoiceNo: varchar('supplier_invoice_no', { length: 100 }),
    note: varchar('note', { length: 1000 }),
    isUrgent: boolean('is_urgent').notNull().default(false),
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
    index('idx_payment_requests_status').on(table.status),
    index('idx_payment_requests_supplier_id').on(table.supplierId),
    index('idx_payment_requests_purchase_order_id').on(table.purchaseOrderId),
    index('idx_payment_requests_created_by').on(table.createdBy),
    index('idx_payment_requests_sent_by').on(table.sentBy),
    index('idx_payment_requests_rejected_by').on(table.rejectedBy),
    index('idx_payment_requests_paid_by').on(table.paidBy),
    index('idx_payment_requests_cancelled_by').on(table.cancelledBy),
    check(
      'chk_payment_requests_request_value_non_negative',
      sql`request_value >= 0`,
    ),
  ],
);

export type PaymentRequestSelect = typeof paymentRequests.$inferSelect;
