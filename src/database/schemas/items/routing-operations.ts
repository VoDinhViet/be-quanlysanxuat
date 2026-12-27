import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { boms } from './boms.js';
import {
  operations,
  OperationType,
  operationTypeEnum,
} from '../core/operations.js';
import { users } from '../identity-access/users.js';

export const routingOperations = pgTable(
  'routing_operations',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    bomId: uuid('bom_id')
      .notNull()
      .references(() => boms.id, { onDelete: 'cascade' }),
    operationId: uuid('operation_id')
      .notNull()
      .references(() => operations.id, { onDelete: 'restrict' }),
    type: operationTypeEnum('type').notNull().default(OperationType.INHOUSE),
    sortOrder: integer('sort_order').notNull().default(0),
    note: varchar('note', { length: 1000 }),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),

    deletedAt: timestamp('deleted_at'),
    deletedBy: uuid('deleted_by').references(() => users.id, {
      onDelete: 'set null',
    }),
  },
  (table) => [
    index('idx_routing_operations_bom_id').on(table.bomId),
    index('idx_routing_operations_operation_id').on(table.operationId),
    index('idx_routing_operations_created_by').on(table.createdBy),
  ],
);

export type RoutingOperationSelect = typeof routingOperations.$inferSelect;
