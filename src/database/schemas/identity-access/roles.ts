import { sql } from 'drizzle-orm';
import {
  boolean,
  jsonb,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import type { PermissionCode } from '../../../constants/permission.constant.js';

export const roles = pgTable('roles', {
  id: uuid('id')
    .default(sql`uuidv7()`)
    .primaryKey(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  description: varchar('description', { length: 500 }),
  permissions: jsonb('permissions')
    .$type<PermissionCode[]>()
    .notNull()
    .default([]),
  isSystem: boolean('is_system').notNull().default(false),
  isProtected: boolean('is_protected').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at')
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),

  deletedAt: timestamp('deleted_at'),
});

export type RoleSelect = typeof roles.$inferSelect;
