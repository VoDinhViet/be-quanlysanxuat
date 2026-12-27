import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { bomItems } from './bom-items.js';
import {
  operations,
  OperationType,
  operationTypeEnum,
} from '../core/operations.js';
import { users } from '../identity-access/users.js';

export const bomOperations = pgTable(
  'bom_operations',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    bomItemId: uuid('bom_item_id')
      .notNull()
      .references(() => bomItems.id, { onDelete: 'cascade' }),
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
    index('idx_bom_operations_bom_item_id').on(table.bomItemId),
    index('idx_bom_operations_operation_id').on(table.operationId),
    index('idx_bom_operations_created_by').on(table.createdBy),
  ],
);

export type BomOperationSelect = typeof bomOperations.$inferSelect;
