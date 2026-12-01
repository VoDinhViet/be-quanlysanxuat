import { sql } from 'drizzle-orm';
import {
  index,
  pgEnum,
  pgTable,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { clientGroups } from './client-groups';
import { users } from '../identity-access/users';
import {
  deletedAtColumn,
  idColumn,
  timestampColumns,
} from '../_shared/columns';

export enum ClientStatus {
  ACTIVE = 'ACTIVE',
  PAUSED = 'PAUSED',
}

export const clientStatusEnum = pgEnum('client_status', [
  ClientStatus.ACTIVE,
  ClientStatus.PAUSED,
]);

export const clients = pgTable(
  'clients',
  {
    ...idColumn,
    code: varchar('code', { length: 50 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    clientGroupId: uuid('client_group_id')
      .notNull()
      .references(() => clientGroups.id, { onDelete: 'restrict' }),
    taxCode: varchar('tax_code', { length: 50 }),
    phoneNumber: varchar('phone_number', { length: 30 }),
    email: varchar('email', { length: 255 }),
    address: varchar('address', { length: 500 }),
    note: varchar('note', { length: 1000 }),
    status: clientStatusEnum('status').notNull().default(ClientStatus.ACTIVE),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestampColumns,

    ...deletedAtColumn,
  },
  (table) => [
    index('idx_clients_client_group_id').on(table.clientGroupId),
    index('idx_clients_created_by').on(table.createdBy),
    index('idx_clients_status')
      .on(table.status)
      .where(sql`deleted_at IS NULL`),
    // Partial unique index — thật sự enforce (khác partial index chỉ để tăng tốc,
    // `.claude/rules/database.md`) — mã do user tự đặt nên phải tái dùng được sau khi xoá mềm.
    uniqueIndex('uq_clients_code_active')
      .on(table.code)
      .where(sql`deleted_at IS NULL`),
  ],
);

export type ClientSelect = typeof clients.$inferSelect;
