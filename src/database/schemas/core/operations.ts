import {
  index,
  pgEnum,
  pgTable,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { users } from '../identity-access/users.js';

/** Công đoạn làm tại xưởng (`INHOUSE`) hay gửi NCC (`OUTSOURCE`). Chép sang
 * `product_operations.type` lúc thêm vào sản phẩm; màn "Gia công ngoài" lọc theo giá trị này. */
export enum OperationType {
  INHOUSE = 'INHOUSE',
  OUTSOURCE = 'OUTSOURCE',
}

export const operationTypeEnum = pgEnum('operation_type', [
  OperationType.INHOUSE,
  OperationType.OUTSOURCE,
]);

export enum OperationStatus {
  ACTIVE = 'ACTIVE',
  INACTIVE = 'INACTIVE',
}

export const operationStatusEnum = pgEnum('operation_status', [
  OperationStatus.ACTIVE,
  OperationStatus.INACTIVE,
]);

/** Danh mục công đoạn (Cắt laser, Hàn, Sơn tĩnh điện...), dùng ở `product_operations`. Chỉ xoá
 * mềm: FK `restrict` không chặn được việc ghi `deletedAt` nên `OperationsService.deleteOperation`
 * tự kiểm. */
export const operations = pgTable(
  'operations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: varchar('code', { length: 50 }).notNull().unique(),
    name: varchar('name', { length: 255 }).notNull(),
    type: operationTypeEnum('type').notNull().default(OperationType.INHOUSE),
    note: varchar('note', { length: 1000 }),
    status: operationStatusEnum('status')
      .notNull()
      .default(OperationStatus.ACTIVE),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),

    deletedAt: timestamp('deleted_at'),
  },
  (table) => [
    index('idx_operations_created_by').on(table.createdBy),
    index('idx_operations_type').on(table.type),
    index('idx_operations_status').on(table.status),
  ],
);

/** Nhân sự được phân công vào công đoạn — công đoạn chính là tổ sản xuất. Nhiều-nhiều: một người
 * có thể thuộc nhiều công đoạn. */
export const operationAssignments = pgTable(
  'operation_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    operationId: uuid('operation_id')
      .notNull()
      .references(() => operations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    unique('uq_operation_assignments_operation_id_user_id').on(
      table.operationId,
      table.userId,
    ),
    index('idx_operation_assignments_user_id').on(table.userId),
  ],
);

export type OperationSelect = typeof operations.$inferSelect;
