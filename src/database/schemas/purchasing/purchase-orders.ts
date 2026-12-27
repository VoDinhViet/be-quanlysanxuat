import { sql } from 'drizzle-orm';
import {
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

import { Currency, currencyEnum } from '../orders/orders.js';
import { paymentTermEnum } from '../suppliers/supplier-payment-info.js';
import { suppliers } from '../suppliers/suppliers.js';
import { purchaseQuotations } from './purchase-quotations.js';
import { users } from '../identity-access/users.js';

export enum PurchaseOrderStatus {
  PENDING_CONFIRMATION = 'PENDING_CONFIRMATION',
  ORDERED = 'ORDERED',
  CANCELLED = 'CANCELLED',
}

export const purchaseOrderStatusEnum = pgEnum('purchase_order_status', [
  PurchaseOrderStatus.PENDING_CONFIRMATION,
  PurchaseOrderStatus.ORDERED,
  PurchaseOrderStatus.CANCELLED,
]);

export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    code: varchar('code', { length: 50 }).notNull().unique(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    quotationId: uuid('quotation_id').references(() => purchaseQuotations.id, {
      onDelete: 'set null',
    }),
    status: purchaseOrderStatusEnum('status')
      .notNull()
      .default(PurchaseOrderStatus.PENDING_CONFIRMATION),
    orderDate: date('order_date', { mode: 'date' }).notNull(),
    expectedDate: date('expected_date', { mode: 'date' }),
    assignedUserId: uuid('assigned_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    paymentTerm: paymentTermEnum('payment_term'),
    note: varchar('note', { length: 1000 }),
    currency: currencyEnum('currency').notNull().default(Currency.VND),
    exchangeRate: numeric('exchange_rate', {
      precision: 18,
      scale: 6,
      mode: 'number',
    })
      .notNull()
      .default(1),
    otherCost: numeric('other_cost', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    otherCostNote: varchar('other_cost_note', { length: 255 }),
    advancePaymentAmount: numeric('advance_payment_amount', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    advancePaymentNote: varchar('advance_payment_note', { length: 255 }),
    orderedBy: uuid('ordered_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    orderedAt: timestamp('ordered_at'),
    cancelledBy: uuid('cancelled_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    cancelledAt: timestamp('cancelled_at'),
    cancellationReason: varchar('cancellation_reason', { length: 1000 }),
    closedBy: uuid('closed_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    closedAt: timestamp('closed_at'),
    closureReason: varchar('closure_reason', { length: 1000 }),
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
    index('idx_purchase_orders_supplier_id').on(table.supplierId),
    index('idx_purchase_orders_quotation_id').on(table.quotationId),
    index('idx_purchase_orders_status').on(table.status),
    index('idx_purchase_orders_created_by').on(table.createdBy),
    index('idx_purchase_orders_assigned_user_id').on(table.assignedUserId),
    index('idx_purchase_orders_ordered_by').on(table.orderedBy),
    index('idx_purchase_orders_cancelled_by').on(table.cancelledBy),
    index('idx_purchase_orders_closed_by').on(table.closedBy),
    check('chk_purchase_orders_other_cost', sql`other_cost >= 0`),
    check(
      'chk_purchase_orders_advance_payment_amount',
      sql`advance_payment_amount >= 0`,
    ),
  ],
);

export type PurchaseOrderSelect = typeof purchaseOrders.$inferSelect;
