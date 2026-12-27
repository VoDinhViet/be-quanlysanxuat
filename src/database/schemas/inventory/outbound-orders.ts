import { sql } from 'drizzle-orm';
import {
  date,
  index,
  pgEnum,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { businessPartners } from '../business-partners/business-partners.js';
import { users } from '../identity-access/users.js';

export enum FulfillmentType {
  STANDARD = 'STANDARD',
  EXPRESS = 'EXPRESS',
  PICKUP = 'PICKUP',
}

export const fulfillmentTypeEnum = pgEnum('fulfillment_type', [
  FulfillmentType.STANDARD,
  FulfillmentType.EXPRESS,
  FulfillmentType.PICKUP,
]);

export enum OutboundOrderInvoiceStatus {
  NOT_ISSUED = 'NOT_ISSUED',
  ISSUED = 'ISSUED',
}

export const outboundOrderInvoiceStatusEnum = pgEnum(
  'outbound_order_invoice_status',
  [OutboundOrderInvoiceStatus.NOT_ISSUED, OutboundOrderInvoiceStatus.ISSUED],
);

export enum OutboundOrderStatus {
  DRAFT = 'DRAFT',
  PENDING_APPROVAL = 'PENDING_APPROVAL',
  PENDING_DELIVERY = 'PENDING_DELIVERY',
  DELIVERED = 'DELIVERED',
  CANCELLED = 'CANCELLED',
  REJECTED = 'REJECTED',
}

export const outboundOrderStatusEnum = pgEnum('outbound_order_status', [
  OutboundOrderStatus.DRAFT,
  OutboundOrderStatus.PENDING_APPROVAL,
  OutboundOrderStatus.PENDING_DELIVERY,
  OutboundOrderStatus.DELIVERED,
  OutboundOrderStatus.CANCELLED,
  OutboundOrderStatus.REJECTED,
]);

export const outboundOrders = pgTable(
  'outbound_orders',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    code: varchar('code', { length: 50 }).notNull().unique(),
    partnerId: uuid('partner_id')
      .notNull()
      .references(() => businessPartners.id, { onDelete: 'restrict' }),
    fulfillmentDate: date('fulfillment_date', { mode: 'date' }).notNull(),
    fulfillmentType: fulfillmentTypeEnum('fulfillment_type').notNull(),
    status: outboundOrderStatusEnum('status')
      .notNull()
      .default(OutboundOrderStatus.DRAFT),
    note: varchar('note', { length: 500 }),
    deliveryAddress: varchar('delivery_address', { length: 500 }),
    receiverName: varchar('receiver_name', { length: 255 }),
    receiverPhone: varchar('receiver_phone', { length: 30 }),
    vehicle: varchar('vehicle', { length: 255 }),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    sentBy: uuid('sent_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    sentAt: timestamp('sent_at'),
    approvedBy: uuid('approved_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    approvedAt: timestamp('approved_at'),
    rejectedBy: uuid('rejected_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    rejectedAt: timestamp('rejected_at'),
    rejectionReason: varchar('rejection_reason', { length: 1000 }),
    invoiceStatus: outboundOrderInvoiceStatusEnum('invoice_status')
      .notNull()
      .default(OutboundOrderInvoiceStatus.NOT_ISSUED),
    invoiceNo: varchar('invoice_no', { length: 100 }),
    invoiceDate: date('invoice_date', { mode: 'date' }),
    invoicedBy: uuid('invoiced_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    invoicedAt: timestamp('invoiced_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('idx_outbound_orders_partner_id').on(table.partnerId),
    index('idx_outbound_orders_status').on(table.status),
    index('idx_outbound_orders_fulfillment_date').on(table.fulfillmentDate),
    index('idx_outbound_orders_created_by').on(table.createdBy),
    index('idx_outbound_orders_sent_by').on(table.sentBy),
    index('idx_outbound_orders_approved_by').on(table.approvedBy),
    index('idx_outbound_orders_rejected_by').on(table.rejectedBy),
    index('idx_outbound_orders_invoiced_by').on(table.invoicedBy),
  ],
);

export type OutboundOrderSelect = typeof outboundOrders.$inferSelect;
