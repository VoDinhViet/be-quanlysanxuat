import { index, integer, pgTable, uuid, varchar } from 'drizzle-orm/pg-core';

import { boms } from './boms.js';
import {
  operations,
  OperationType,
  operationTypeEnum,
} from '../core/operations.js';
import { users } from '../identity-access/users.js';
import {
  deletedAtColumn,
  idColumn,
  timestampColumns,
} from '../_shared/columns.js';

/**
 * Công đoạn as-used của Cấp 0 (chính sản phẩm gốc, không phải một node `bom_items`) — gắn thẳng
 * vào `boms.id`, tách khỏi `bom_operations` (node COMPONENT) vì Cấp 0 không phải một node `bom_items`.
 *
 *
 * Rules: cùng `bom_operations` — `operationId` bất biến sau khi thêm (đổi = xoá + thêm lại);
 * không unique trên `(bomId, operationId)` (một chuỗi được lặp lại cùng công đoạn); `type` chép
 * từ `operations.type` lúc thêm.
 *
 */
export const routingOperations = pgTable(
  'routing_operations',
  {
    ...idColumn,
    bomId: uuid('bom_id')
      .notNull()
      .references(() => boms.id, { onDelete: 'cascade' }),
    // restrict: một công đoạn đang được routing tham chiếu không thể bị xoá cứng ra khỏi dưới chân
    // nó — `operations` tự soft-delete được, không cần hard-delete.
    operationId: uuid('operation_id')
      .notNull()
      .references(() => operations.id, { onDelete: 'restrict' }),
    type: operationTypeEnum('type').notNull().default(OperationType.INHOUSE),
    sortOrder: integer('sort_order').notNull().default(0),
    note: varchar('note', { length: 1000 }),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestampColumns,

    ...deletedAtColumn,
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
