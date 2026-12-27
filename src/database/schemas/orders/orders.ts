import { sql } from 'drizzle-orm';
import {
  date,
  index,
  numeric,
  pgEnum,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { partnerPeople } from '../business-partners/partner-people.js';
import { businessPartners } from '../business-partners/business-partners.js';
import {
  PaymentTerm,
  paymentTermEnum,
} from '../suppliers/supplier-payment-info.js';
import { users } from '../identity-access/users.js';

export enum OrderStatus {
  DRAFT = 'DRAFT',
  PENDING_CONFIRMATION = 'PENDING_CONFIRMATION',
  REJECTED = 'REJECTED',
  AWAITING_PRODUCTION = 'AWAITING_PRODUCTION',
  IN_PROGRESS = 'IN_PROGRESS',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED',
}

export const orderStatusEnum = pgEnum('order_status', [
  OrderStatus.DRAFT,
  OrderStatus.PENDING_CONFIRMATION,
  OrderStatus.REJECTED,
  OrderStatus.AWAITING_PRODUCTION,
  OrderStatus.IN_PROGRESS,
  OrderStatus.COMPLETED,
  OrderStatus.CANCELLED,
]);

export { PaymentTerm };

export enum Currency {
  VND = 'VND',
  USD = 'USD',
}

export const currencyEnum = pgEnum('currency', [Currency.VND, Currency.USD]);

export enum OrderDiscountType {
  PERCENT = 'PERCENT',
  AMOUNT = 'AMOUNT',
}

export const orderDiscountTypeEnum = pgEnum('order_discount_type', [
  OrderDiscountType.PERCENT,
  OrderDiscountType.AMOUNT,
]);

export const orders = pgTable(
  'orders',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    code: varchar('code', { length: 50 }).notNull().unique(),
    partnerId: uuid('partner_id').references(() => businessPartners.id, {
      onDelete: 'restrict',
    }),
    assignedUserId: uuid('assigned_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    orderDate: date('order_date', { mode: 'date' }).notNull(),
    dueDate: date('due_date', { mode: 'date' }),
    buyerPoNo: varchar('buyer_po_no', { length: 100 }),
    partnerPersonId: uuid('partner_person_id').references(
      () => partnerPeople.id,
      { onDelete: 'restrict' },
    ),
    consigneeAddress: varchar('consignee_address', { length: 500 }),
    paymentTerm: paymentTermEnum('payment_term'),
    currency: currencyEnum('currency').notNull().default(Currency.VND),
    exchangeRate: numeric('exchange_rate', {
      precision: 18,
      scale: 6,
      mode: 'number',
    })
      .notNull()
      .default(1),
    status: orderStatusEnum('status').notNull().default(OrderStatus.DRAFT),
    approvedBy: uuid('approved_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    approvedAt: timestamp('approved_at'),
    rejectedBy: uuid('rejected_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    rejectedAt: timestamp('rejected_at'),
    rejectionReason: varchar('rejection_reason', { length: 1000 }),
    completedAt: timestamp('completed_at'),
    completedBy: uuid('completed_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    completionReason: varchar('completion_reason', { length: 500 }),
    subtotal: numeric('subtotal', { precision: 18, scale: 4, mode: 'number' })
      .notNull()
      .default(0),
    discountType: orderDiscountTypeEnum('discount_type')
      .notNull()
      .default(OrderDiscountType.PERCENT),
    discountValue: numeric('discount_value', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    discountAmount: numeric('discount_amount', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    vatPercent: numeric('vat_percent', {
      precision: 7,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    vatAmount: numeric('vat_amount', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    shippingFee: numeric('shipping_fee', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    total: numeric('total', { precision: 18, scale: 4, mode: 'number' })
      .notNull()
      .default(0),
    note: varchar('note', { length: 1000 }),
    internalNote: varchar('internal_note', { length: 1000 }),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),

    deletedAt: timestamp('deleted_at'),
  },
  (table) => [
    index('idx_orders_partner_id').on(table.partnerId),
    index('idx_orders_partner_person_id').on(table.partnerPersonId),
    index('idx_orders_assigned_user_id').on(table.assignedUserId),
    index('idx_orders_completed_by').on(table.completedBy),
    index('idx_orders_created_by').on(table.createdBy),
    index('idx_orders_status')
      .on(table.status)
      .where(sql`deleted_at IS NULL`),
  ],
);

export type OrderSelect = typeof orders.$inferSelect;
