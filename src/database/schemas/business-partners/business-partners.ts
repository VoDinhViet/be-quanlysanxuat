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
import { partnerGroups } from './partner-groups.js';
import { users } from '../identity-access/users.js';

export enum PartnerStatus {
  ACTIVE = 'ACTIVE',
  PAUSED = 'PAUSED',
}

export const partnerStatusEnum = pgEnum('partner_status', [
  PartnerStatus.ACTIVE,
  PartnerStatus.PAUSED,
]);

export const businessPartners = pgTable(
  'business_partners',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: varchar('code', { length: 50 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    partnerGroupId: uuid('partner_group_id')
      .notNull()
      .references(() => partnerGroups.id, { onDelete: 'restrict' }),
    taxCode: varchar('tax_code', { length: 50 }),
    phoneNumber: varchar('phone_number', { length: 30 }),
    email: varchar('email', { length: 255 }),
    address: varchar('address', { length: 500 }),
    note: varchar('note', { length: 1000 }),
    status: partnerStatusEnum('status').notNull().default(PartnerStatus.ACTIVE),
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
    index('idx_business_partners_partner_group_id').on(table.partnerGroupId),
    index('idx_business_partners_created_by').on(table.createdBy),
    index('idx_business_partners_status')
      .on(table.status)
      .where(sql`deleted_at IS NULL`),
    // Partial unique index — thật sự enforce (khác partial index chỉ để tăng tốc,
    // `.claude/rules/database.md`) — mã do user tự đặt nên phải tái dùng được sau khi xoá mềm.
    uniqueIndex('uq_business_partners_code_active')
      .on(table.code)
      .where(sql`deleted_at IS NULL`),
  ],
);

export type BusinessPartnerSelect = typeof businessPartners.$inferSelect;
