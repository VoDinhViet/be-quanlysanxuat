import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  numeric,
  pgTable,
  timestamp,
  type AnyPgColumn,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { operationTypeEnum, operations } from '../core/operations.js';
import { users } from '../identity-access/users.js';
import { productOperations } from '../items/product-operations.js';
import { productionJobBomItems } from './production-job-bom-items.js';
import { productionJobs } from './production-jobs.js';

/**
 * Snapshot công đoạn của từng node trong một Job, chép từ `product_operations` của sản phẩm (node
 * `FG`) hoặc sản phẩm con (node `PRODUCT`) lúc tạo Job hoặc `reloadSnapshot`.
 *
 * Rules:
 * - `code`/`name`/`type` là **snapshot text**, nguồn hiển thị chính, độc lập `operations` sống.
 *   `operationId` chỉ là liên kết tham khảo (`set null` khi bị xoá).
 * - `productOperationId` là bước BOM sinh ra công đoạn, để Job làm mới cụm cắt đúng tới bước NG
 *   khi sản phẩm dùng một công đoạn danh mục hai lần. Null với Job cũ không khớp được duy nhất.
 * - Không unique `(productionJobBomItemId, operationId)`: một sản phẩm được lặp lại cùng công
 *   đoạn (`product_operations` cũng vậy), ép unique sẽ nuốt mất bước khi copy.
 * - `successorId` là bước kế tiếp, ghi một lần lúc chụp snapshot (`createJobSnapshot`) và không đổi
 *   sau đó vì thứ tự công đoạn của Job đã cố định; null khi không còn bước nào phía sau.
 * - `completedQuantity`/`rejectedQuantity`/`completedDate` chỉ sửa tay qua `POST .../reports`
 *   (`ProductionExecutionService`, cộng dồn và ghi thêm một dòng `production_job_operation_reports`;
 *   chỉ khi Job `IN_PROGRESS`, `E087`). Công đoạn `OUTSOURCE` bị chặn ở đó (`E260`), tự ghi qua
 *   `recomputeOutsourcedOperationProgress` khi OS-IN post/cancel.
 * - Đóng tay (`manualClosedAt`) đặt `completedDate` mà SL đạt vẫn < kế hoạch; sau đó chặn báo cáo
 *   thêm (`E364`) và `recomputeOutsourcedOperationProgress` không xoá `completedDate`. Mở lại để
 *   báo thêm.
 * - `dueDate` là cột kế hoạch điều độ, sửa qua `PATCH .../due-date` và `PATCH .../operations/plan`
 *   (`ProductionJobsService`): ghi đè thẳng, chỉ khi Job `IN_PROGRESS` (`E087`), không phân biệt
 *   `OUTSOURCE` vì không phải số liệu OS-IN tự ghi.
 */
export const productionJobOperations = pgTable(
  'production_job_operations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    productionJobId: uuid('production_job_id')
      .notNull()
      .references(() => productionJobs.id, { onDelete: 'cascade' }),
    productionJobBomItemId: uuid('production_job_bom_item_id')
      .notNull()
      .references(() => productionJobBomItems.id, { onDelete: 'cascade' }),
    operationId: uuid('operation_id').references(() => operations.id, {
      onDelete: 'set null',
    }),
    productOperationId: uuid('product_operation_id').references(
      () => productOperations.id,
      { onDelete: 'set null' },
    ),
    code: varchar('code', { length: 50 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    type: operationTypeEnum('type').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    successorId: uuid('successor_id').references(
      (): AnyPgColumn => productionJobOperations.id,
      { onDelete: 'set null' },
    ),
    note: varchar('note', { length: 1000 }),
    completedQuantity: numeric('completed_quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    rejectedQuantity: numeric('rejected_quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    completedDate: date('completed_date', { mode: 'date' }),
    // Thời điểm server ghi lần báo cáo/cập nhật tiến độ gần nhất; null = chưa từng cập nhật.
    lastReportedAt: timestamp('last_reported_at'),
    // Đóng tay khi SL đạt chưa đủ kế hoạch (`ProductionExecutionCloseService`): ghi kèm
    // `completedDate`. Cả ba cột null = công đoạn không đóng tay (xong do đủ SL, hoặc chưa xong).
    manualClosedAt: timestamp('manual_closed_at'),
    manualClosedBy: uuid('manual_closed_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    manualCloseReason: varchar('manual_close_reason', { length: 500 }),
    dueDate: date('due_date', { mode: 'date' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('idx_production_job_operations_production_job_id').on(
      table.productionJobId,
    ),
    index('idx_production_job_operations_production_job_bom_item_id').on(
      table.productionJobBomItemId,
    ),
    index('idx_production_job_operations_operation_id').on(table.operationId),
    index('idx_production_job_operations_product_operation_id').on(
      table.productOperationId,
    ),
    index('idx_production_job_operations_successor_id').on(table.successorId),
    index('idx_production_job_operations_manual_closed_by').on(
      table.manualClosedBy,
    ),
    check(
      'chk_production_job_operations_completed_quantity_non_negative',
      sql`completed_quantity >= 0`,
    ),
    check(
      'chk_production_job_operations_rejected_quantity_non_negative',
      sql`rejected_quantity >= 0`,
    ),
  ],
);

export type ProductionJobOperationSelect =
  typeof productionJobOperations.$inferSelect;
