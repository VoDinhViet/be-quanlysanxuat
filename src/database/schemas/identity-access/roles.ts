import { boolean, jsonb, pgTable, varchar } from 'drizzle-orm/pg-core';

import type { PermissionCode } from '../../../constants/permission.constant.js';
import {
  deletedAtColumn,
  idColumn,
  timestampColumns,
} from '../_shared/columns.js';

/**
 * A role is a named bundle of permission codes.
 *
 * Rules:
 * - Permissions themselves are a fixed catalogue defined in code (`PERMISSION_CODES`); a role
 *   only *references* those codes via the `permissions` array. `RolesService` validates every
 *   write against that catalogue (`E031`); a row edited outside the API can still drift, which
 *   `RolesService.onModuleInit` logs at boot (`docs/CODEMAPS/identity-access.md`).
 * - `isSystem` roles (e.g. Super Admin) are seeded and protected from edit/delete.
 * - `isProtected` roles are hidden from `GET /roles`; still assignable directly by known `roleId`.
 */
export const roles = pgTable('roles', {
  ...idColumn,
  code: varchar('code', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 255 }).notNull(),
  description: varchar('description', { length: 500 }),
  permissions: jsonb('permissions')
    .$type<PermissionCode[]>()
    .notNull()
    .default([]),
  isSystem: boolean('is_system').notNull().default(false),
  isProtected: boolean('is_protected').notNull().default(false),
  ...timestampColumns,

  ...deletedAtColumn,
});

export type RoleSelect = typeof roles.$inferSelect;
