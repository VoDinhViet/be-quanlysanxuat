import {
  date,
  index,
  pgEnum,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { departments } from '../core/departments.js';
import { productionJobs } from '../production/production-jobs.js';
import { productionOrders } from '../production/production-orders.js';
import { users } from '../identity-access/users.js';

export enum PurchaseRequestStatus {
  DRAFT = 'DRAFT',
  PENDING_APPROVAL = 'PENDING_APPROVAL',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
}

export const purchaseRequestStatusEnum = pgEnum('purchase_request_status', [
  PurchaseRequestStatus.DRAFT,
  PurchaseRequestStatus.PENDING_APPROVAL,
  PurchaseRequestStatus.APPROVED,
  PurchaseRequestStatus.REJECTED,
]);

/**
 * Đề xuất mua hàng — phiếu xin duyệt nội bộ, không phải procurement. Hai đường sinh (lập tay
 * `POST /purchase-requests`, tự động từ `startJob`), vòng đời và quyền: xem
 * `docs/CODEMAPS/purchasing.md`
 */
export const purchaseRequests = pgTable(
  'purchase_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: varchar('code', { length: 50 }).notNull().unique(),
    neededDate: date('needed_date', { mode: 'date' }).notNull(),
    departmentId: uuid('department_id')
      .notNull()
      .references(() => departments.id, { onDelete: 'restrict' }),
    productionOrderId: uuid('production_order_id').references(
      () => productionOrders.id,
      { onDelete: 'set null' },
    ),
    // Job bị hard-delete khi LSX được duyệt lại (`ProductionOrdersService.seedPlan`) — `restrict`
    // sẽ chặn luồng đó, `cascade` sẽ xoá mất chứng từ đề xuất đã sinh.
    productionJobId: uuid('production_job_id').references(
      () => productionJobs.id,
      { onDelete: 'set null' },
    ),
    status: purchaseRequestStatusEnum('status')
      .notNull()
      .default(PurchaseRequestStatus.DRAFT),
    note: varchar('note', { length: 1000 }),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    sentBy: uuid('sent_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    sentAt: timestamp('sent_at'),
    approvedBy: uuid('approved_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    approvedAt: timestamp('approved_at'),
    rejectedBy: uuid('rejected_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    rejectedAt: timestamp('rejected_at'),
    rejectionReason: varchar('rejection_reason', { length: 1000 }),
    // Lưu trữ không đổi `status`: phiếu giữ nguyên trạng thái lúc lưu trữ, chỉ ẩn khỏi các màn
    // đang dùng. Dòng chưa xong được đánh "Không mua" (`cancelled*` của dòng) cùng lúc.
    archivedAt: timestamp('archived_at'),
    archivedBy: uuid('archived_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    archiveReason: varchar('archive_reason', { length: 500 }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('idx_purchase_requests_department_id').on(table.departmentId),
    index('idx_purchase_requests_production_order_id').on(
      table.productionOrderId,
    ),
    index('idx_purchase_requests_production_job_id').on(table.productionJobId),
    index('idx_purchase_requests_created_by').on(table.createdBy),
    index('idx_purchase_requests_status').on(table.status),
    index('idx_purchase_requests_needed_date').on(table.neededDate),
    index('idx_purchase_requests_sent_by').on(table.sentBy),
    index('idx_purchase_requests_approved_by').on(table.approvedBy),
    index('idx_purchase_requests_rejected_by').on(table.rejectedBy),
    index('idx_purchase_requests_archived_by').on(table.archivedBy),
  ],
);

export type PurchaseRequestSelect = typeof purchaseRequests.$inferSelect;
