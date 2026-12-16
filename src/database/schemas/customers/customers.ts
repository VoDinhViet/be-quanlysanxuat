import { sql } from 'drizzle-orm';
import {
  index,
  pgEnum,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { customerGroups } from './customer-groups.js';
import { users } from '../identity-access/users.js';

export enum CustomerStatus {
  ACTIVE = 'ACTIVE',
  PAUSED = 'PAUSED',
}

export const customerStatusEnum = pgEnum('customer_status', [
  CustomerStatus.ACTIVE,
  CustomerStatus.PAUSED,
]);

export const customers = pgTable(
  'customers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: varchar('code', { length: 50 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    customerGroupId: uuid('customer_group_id')
      .notNull()
      .references(() => customerGroups.id, { onDelete: 'restrict' }),
    taxCode: varchar('tax_code', { length: 50 }),
    phoneNumber: varchar('phone_number', { length: 30 }),
    email: varchar('email', { length: 255 }),
    address: varchar('address', { length: 500 }),
    note: varchar('note', { length: 1000 }),
    status: customerStatusEnum('status')
      .notNull()
      .default(CustomerStatus.ACTIVE),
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
    index('idx_customers_customer_group_id').on(table.customerGroupId),
    index('idx_customers_created_by').on(table.createdBy),
    index('idx_customers_status')
      .on(table.status)
      .where(sql`deleted_at IS NULL`),
    // Partial unique index — thật sự enforce (khác partial index chỉ để tăng tốc,
    // `.claude/rules/database.md`) — mã do user tự đặt nên phải tái dùng được sau khi xoá mềm.
    uniqueIndex('uq_customers_code_active')
      .on(table.code)
      .where(sql`deleted_at IS NULL`),
  ],
);

export type CustomerSelect = typeof customers.$inferSelect;
