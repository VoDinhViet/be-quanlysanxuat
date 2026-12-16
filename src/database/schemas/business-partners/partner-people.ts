import {
  boolean,
  index,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { businessPartners } from './business-partners.js';

/** 1-many with businessPartners. Update sửa tại chỗ theo `id` để `orders.partnerPersonId` không mất
 * (`BusinessPartnersService.replacePartnerPeople`). */
export const partnerPeople = pgTable(
  'partner_people',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    partnerId: uuid('partner_id')
      .notNull()
      .references(() => businessPartners.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    position: varchar('position', { length: 255 }),
    phoneNumber: varchar('phone_number', { length: 30 }),
    email: varchar('email', { length: 255 }),
    note: varchar('note', { length: 500 }),
    isPrimary: boolean('is_primary').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_partner_people_partner_id').on(table.partnerId)],
);

export type PartnerPersonSelect = typeof partnerPeople.$inferSelect;
