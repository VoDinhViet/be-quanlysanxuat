import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { roles } from './roles.js';
import { users } from './users.js';

export const credentials = pgTable(
  'credentials',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'restrict' }),
    username: varchar('username', { length: 100 }).notNull(),
    email: varchar('email', { length: 255 }).notNull().unique(),
    password: varchar('password', { length: 255 }).notNull(),
    roleId: uuid('role_id').references(() => roles.id, {
      onDelete: 'set null',
    }),
    credentialEnabled: boolean('credential_enabled').default(true).notNull(),
    isProtected: boolean('is_protected').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('idx_credentials_role_id').on(table.roleId),
    uniqueIndex('uq_credentials_username_lower').on(
      sql`lower(${table.username})`,
    ),
  ],
);

export type CredentialSelect = typeof credentials.$inferSelect;
