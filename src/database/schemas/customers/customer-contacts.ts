import { boolean, index, pgTable, uuid, varchar } from 'drizzle-orm/pg-core';

import { customers } from './customers';
import { createdAtColumn, idColumn } from '../_shared/columns';

/** 1-many with customers: a customer can have multiple contacts, replace-all on update — no
 * `updatedAt`, a row is deleted and reinserted rather than mutated (cited as precedent by
 * `production_order_logs`). */
export const customerContacts = pgTable(
  'customer_contacts',
  {
    ...idColumn,
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    position: varchar('position', { length: 255 }),
    phoneNumber: varchar('phone_number', { length: 30 }),
    email: varchar('email', { length: 255 }),
    note: varchar('note', { length: 500 }),
    isPrimary: boolean('is_primary').notNull().default(false),
    ...createdAtColumn,
  },
  (table) => [index('idx_customer_contacts_customer_id').on(table.customerId)],
);

export type CustomerContactSelect = typeof customerContacts.$inferSelect;
