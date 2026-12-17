import {
  index,
  integer,
  pgTable,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import {
  operations,
  OperationType,
  operationTypeEnum,
} from '../core/operations.js';
import { users } from '../identity-access/users.js';
import { items } from './items.js';

/**
 * Công đoạn của một sản phẩm (FG) theo `sortOrder`; dòng BOM gắn vào đây để biết vật tư được dùng,
 * hay sản phẩm con được lắp, ở bước nào.
 *
 * Rules:
 * - `operationId` bất biến (đổi là xoá rồi thêm); không unique `(productId, operationId)`.
 * - `type` chép từ `operations.type` lúc thêm, vì LSX và JOB đang chạy dựa trên giá trị này.
 * - `uq_product_operations_id_product` cho `bom_lines` tham chiếu bằng khoá kép.
 */
export const productOperations = pgTable(
  'product_operations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    productId: uuid('product_id')
      .notNull()
      .references(() => items.id, { onDelete: 'cascade' }),
    // restrict: `operations` tự xoá mềm được, không cần xoá cứng một công đoạn đang được dùng.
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
    index('idx_product_operations_product_id').on(table.productId),
    index('idx_product_operations_operation_id').on(table.operationId),
    index('idx_product_operations_created_by').on(table.createdBy),
    unique('uq_product_operations_id_product').on(table.id, table.productId),
  ],
);

export type ProductOperationSelect = typeof productOperations.$inferSelect;
