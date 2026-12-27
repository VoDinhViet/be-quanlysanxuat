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
import { suppliers } from '../suppliers/suppliers.js';
import { users } from '../identity-access/users.js';

export enum OutsourcingOrderStatus {
  DRAFT = 'DRAFT',
  PENDING_APPROVAL = 'PENDING_APPROVAL',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
  SENT = 'SENT',
  PARTIAL = 'PARTIAL',
  WAITING_QC = 'WAITING_QC',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED',
}

export const outsourcingOrderStatusEnum = pgEnum('outsourcing_order_status', [
  OutsourcingOrderStatus.DRAFT,
  OutsourcingOrderStatus.PENDING_APPROVAL,
  OutsourcingOrderStatus.APPROVED,
  OutsourcingOrderStatus.REJECTED,
  OutsourcingOrderStatus.SENT,
  OutsourcingOrderStatus.PARTIAL,
  OutsourcingOrderStatus.WAITING_QC,
  OutsourcingOrderStatus.COMPLETED,
  OutsourcingOrderStatus.CANCELLED,
]);

export enum OutsourcingOrderOrigin {
  FROM_JOB = 'FROM_JOB',
  MANUAL = 'MANUAL',
}

export const outsourcingOrderOriginEnum = pgEnum('outsourcing_order_origin', [
  OutsourcingOrderOrigin.FROM_JOB,
  OutsourcingOrderOrigin.MANUAL,
]);

export const outsourcingOrders = pgTable(
  'outsourcing_orders',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    code: varchar('code', { length: 50 }).notNull().unique(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    sendDate: date('send_date', { mode: 'date' }).notNull(),
    expectedReturnDate: date('expected_return_date', { mode: 'date' }),
    origin: outsourcingOrderOriginEnum('origin')
      .notNull()
      .default(OutsourcingOrderOrigin.FROM_JOB),
    status: outsourcingOrderStatusEnum('status')
      .notNull()
      .default(OutsourcingOrderStatus.DRAFT),
    note: varchar('note', { length: 1000 }),
    submittedBy: uuid('submitted_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    submittedAt: timestamp('submitted_at'),
    approvedBy: uuid('approved_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    approvedAt: timestamp('approved_at'),
    rejectedBy: uuid('rejected_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    rejectedAt: timestamp('rejected_at'),
    rejectionReason: varchar('rejection_reason', { length: 1000 }),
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
    index('idx_outsourcing_orders_supplier_id').on(table.supplierId),
    index('idx_outsourcing_orders_status').on(table.status),
    index('idx_outsourcing_orders_send_date').on(table.sendDate),
    index('idx_outsourcing_orders_created_by').on(table.createdBy),
    index('idx_outsourcing_orders_posted_by').on(table.postedBy),
  ],
);

export type OutsourcingOrderSelect = typeof outsourcingOrders.$inferSelect;
