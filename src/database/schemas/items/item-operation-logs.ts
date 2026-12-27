import { sql } from 'drizzle-orm';
import {
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import { bomItems } from './bom-items.js';
import { items } from './items.js';
import { operations } from '../core/operations.js';
import { users } from '../identity-access/users.js';

export enum ItemOperationLogAction {
  CREATED = 'CREATED',
  COPIED = 'COPIED',
  UPDATED = 'UPDATED',
  DELETED = 'DELETED',
  DELETED_WITH_PART = 'DELETED_WITH_PART',
}

export const itemOperationLogActionEnum = pgEnum('item_operation_log_action', [
  ItemOperationLogAction.CREATED,
  ItemOperationLogAction.COPIED,
  ItemOperationLogAction.UPDATED,
  ItemOperationLogAction.DELETED,
  ItemOperationLogAction.DELETED_WITH_PART,
]);

export enum ItemOperationStepLevel {
  ROUTING = 'ROUTING',
  PART = 'PART',
}

export const itemOperationStepLevelEnum = pgEnum('item_operation_step_level', [
  ItemOperationStepLevel.ROUTING,
  ItemOperationStepLevel.PART,
]);

export const itemOperationLogs = pgTable(
  'item_operation_logs',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    action: itemOperationLogActionEnum('action').notNull(),
    stepLevel: itemOperationStepLevelEnum('step_level').notNull(),
    stepId: uuid('step_id').notNull(),
    operationId: uuid('operation_id')
      .notNull()
      .references(() => operations.id, { onDelete: 'restrict' }),
    bomItemId: uuid('bom_item_id').references(() => bomItems.id, {
      onDelete: 'set null',
    }),
    content: text('content').notNull(),
    performedBy: uuid('performed_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_item_operation_logs_item_id').on(table.itemId),
    index('idx_item_operation_logs_step_id').on(table.stepId),
    index('idx_item_operation_logs_operation_id').on(table.operationId),
    index('idx_item_operation_logs_bom_item_id').on(table.bomItemId),
    index('idx_item_operation_logs_performed_by').on(table.performedBy),
  ],
);

export type ItemOperationLogSelect = typeof itemOperationLogs.$inferSelect;
