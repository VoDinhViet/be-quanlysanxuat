import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  numeric,
  pgEnum,
  pgTable,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { items } from '../items/items.js';
import { productionOrders } from './production-orders.js';
import { users } from '../identity-access/users.js';

/**
 * Vòng đời Job. `WAITING_QC`/`WAITING_DELIVERY`/`COMPLETED` chuyển tự động theo tiến độ QC và nhập
 * kho thành phẩm, không có route tay. `SUSPENDED` (treo) chỉ có ở Job theo ngưỡng NG: NG vượt mức
 * mà NCR của công đoạn chưa quyết, tự về `IN_PROGRESS` khi hết NCR chờ. Xem
 * `docs/CODEMAPS/production.md`.
 */
export enum ProductionJobStatus {
  PENDING = 'PENDING',
  IN_PROGRESS = 'IN_PROGRESS',
  SUSPENDED = 'SUSPENDED',
  WAITING_QC = 'WAITING_QC',
  WAITING_DELIVERY = 'WAITING_DELIVERY',
  COMPLETED = 'COMPLETED',
}

export const productionJobStatusEnum = pgEnum('production_job_status', [
  ProductionJobStatus.PENDING,
  ProductionJobStatus.IN_PROGRESS,
  ProductionJobStatus.SUSPENDED,
  ProductionJobStatus.WAITING_QC,
  ProductionJobStatus.WAITING_DELIVERY,
  ProductionJobStatus.COMPLETED,
]);

/**
 * Job sản xuất — 1 thành phẩm (FG) = 1 Job trong một LSX; số lượng gộp từ mọi dòng
 * `production_order_items` cùng `itemId` (Job là đơn vị việc của xưởng, không 1-1 với
 * `orderItemId`). Chỉ sinh qua `ProductionJobsService.createJobs`, gọi từ
 * `ProductionOrdersService.approveProductionOrder` và `NcrsService.createProductionOrder`. Xem
 * `docs/CODEMAPS/production.md`.
 *
 * Rules:
 * - Snapshot BOM/công đoạn/vật tư dựng lúc `createJobs`. Tiến độ theo từng công đoạn nằm ở
 *   `production_job_operations` (`completedQuantity`/`completedDate`), không ở bảng này.
 * - `itemRevision` chụp cùng BOM (lúc `createJobs`, và chụp lại ở `reloadSnapshot`): sửa
 *   `items.revision` sau đó không làm Job đổi nhãn cho tới lần chụp lại. Tạm nullable để app cũ
 *   vẫn tạo được Job lúc deploy; migration sau sẽ đặt `NOT NULL`.
 * - `completedBy`/`completedAt` ghi khi `status` thành `COMPLETED`
 *   (`InventoryReceiptsService.closeJobIfFullyReceived`), không có route tay.
 * - `operationsApprovedBy`/`operationsApprovedAt` chỉ giữ dữ liệu cũ: bước duyệt công đoạn riêng
 *   đã bỏ, không còn code nào ghi.
 * - Chưa có cột sản lượng đạt/phế hay thông tin huỷ ở mức Job (`producedQty`, `cancelledAt`...).
 * - Lịch sử thao tác ở `production_job_logs`; hai mốc `WAITING_QC`/`WAITING_DELIVERY` cố ý không
 *   có cột người/thời điểm riêng.
 */
export const productionJobs = pgTable(
  'production_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: varchar('code', { length: 50 }).notNull().unique(),
    productionOrderId: uuid('production_order_id')
      .notNull()
      .references(() => productionOrders.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    itemRevision: varchar('item_revision', { length: 50 }),
    quantity: numeric('quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    // % hao hụt hiệu lực của Job: bình quân gia quyền theo SL các dòng LSX cùng sản phẩm.
    ngPercent: numeric('ng_percent', {
      precision: 7,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    // Job tạo từ khi có luật ngưỡng NG: công đoạn xong theo mức đầu vào, không đóng tay. Job cũ và
    // Job làm lại của NCR giữ luật cũ (xong khi SL đạt đủ kế hoạch).
    usesNgThreshold: boolean('uses_ng_threshold').notNull().default(false),
    // Chặn báo cáo / gửi gia công khi chưa lãnh đủ vật tư. JOB tạo trước khi có luật giữ `false`.
    requiresSupplyIssue: boolean('requires_supply_issue')
      .notNull()
      .default(false),
    status: productionJobStatusEnum('status')
      .notNull()
      .default(ProductionJobStatus.PENDING),
    startedBy: uuid('started_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    startedAt: timestamp('started_at'),
    snapshotLoadedAt: timestamp('snapshot_loaded_at'),
    snapshotEditedAt: timestamp('snapshot_edited_at'),
    operationsApprovedBy: uuid('operations_approved_by').references(
      () => users.id,
      { onDelete: 'set null' },
    ),
    operationsApprovedAt: timestamp('operations_approved_at'),
    completedBy: uuid('completed_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    completedAt: timestamp('completed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    unique('uq_production_jobs_order_item').on(
      table.productionOrderId,
      table.itemId,
    ),
    index('idx_production_jobs_item_id').on(table.itemId),
    index('idx_production_jobs_status').on(table.status),
    index('idx_production_jobs_started_by').on(table.startedBy),
    index('idx_production_jobs_operations_approved_by').on(
      table.operationsApprovedBy,
    ),
    index('idx_production_jobs_completed_by').on(table.completedBy),
    check('chk_production_jobs_quantity', sql`quantity > 0`),
    check('chk_production_jobs_ng_percent', sql`ng_percent BETWEEN 0 AND 100`),
    check(
      'chk_production_jobs_status_fields',
      // Không nêu 'SUSPENDED': `ADD VALUE` và giá trị mới không dùng được trong cùng transaction
      // migrate. Mọi trạng thái đang chạy (kể cả SUSPENDED) cần started_at và chưa completed_at.
      sql`(status = 'PENDING' AND started_at IS NULL AND completed_at IS NULL)
          OR (status = 'COMPLETED' AND started_at IS NOT NULL AND completed_at IS NOT NULL)
          OR (status NOT IN ('PENDING', 'COMPLETED') AND started_at IS NOT NULL AND completed_at IS NULL)`,
    ),
  ],
);

export type ProductionJobSelect = typeof productionJobs.$inferSelect;
