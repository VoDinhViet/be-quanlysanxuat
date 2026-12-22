import { sql } from 'drizzle-orm';
import {
  check,
  index,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  type AnyPgColumn,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { businessPartners } from '../business-partners/business-partners.js';
import { departments } from '../core/departments.js';
import { users } from '../identity-access/users.js';
import {
  StockQualityStatus,
  stockQualityStatusEnum,
} from '../inventory/inventory-balances.js';
import { inventoryReceipts } from '../inventory/inventory-receipts.js';
import { items } from '../items/items.js';
import { orders } from '../orders/orders.js';
import { productionJobOperations } from '../production/production-job-operations.js';
import { productionJobs } from '../production/production-jobs.js';
import { qualityInspections } from './quality-inspections.js';

/** `INTERNAL` = NCR-NB (lỗi nội bộ, sinh từ OQC sàng lọc hoặc tạo tay); `PARTNER` = NCR-KH
 * (khách hàng phản hồi, chỉ tạo tay). */
export enum NcrType {
  INTERNAL = 'INTERNAL',
  PARTNER = 'PARTNER',
}

export const ncrTypeEnum = pgEnum('ncr_type', [
  NcrType.INTERNAL,
  NcrType.PARTNER,
]);

/** `OQC` = lô OQC sàng lọc có hàng NG; `RECEIPT` = phiếu nhập thành phẩm kho đếm thiếu so với số
 * OQC đạt (`inventory_receipt_id`); `MANUAL` = tạo tay; `OPERATION` = NG vượt mức của một công
 * đoạn Job (`production_job_operation_id`). */
export enum NcrOriginType {
  OQC = 'OQC',
  RECEIPT = 'RECEIPT',
  MANUAL = 'MANUAL',
  OPERATION = 'OPERATION',
}

export const ncrOriginTypeEnum = pgEnum('ncr_origin_type', [
  NcrOriginType.OQC,
  NcrOriginType.RECEIPT,
  NcrOriginType.MANUAL,
  NcrOriginType.OPERATION,
]);

/**
 * `OPEN` (chờ phân tích) → `PENDING_APPROVAL` → `APPROVED` → `IN_PROGRESS` (đã tạo LSX phụ) hoặc
 * `PENDING_QC` (không tạo LSX, chờ OQC lại) → `CLOSED`. `REJECTED` = Giám đốc không duyệt, NCR quay
 * lại sửa phương án rồi gửi duyệt lại.
 */
export enum NcrStatus {
  OPEN = 'OPEN',
  PENDING_APPROVAL = 'PENDING_APPROVAL',
  APPROVED = 'APPROVED',
  IN_PROGRESS = 'IN_PROGRESS',
  PENDING_QC = 'PENDING_QC',
  CLOSED = 'CLOSED',
  REJECTED = 'REJECTED',
}

export const ncrStatusEnum = pgEnum('ncr_status', [
  NcrStatus.OPEN,
  NcrStatus.PENDING_APPROVAL,
  NcrStatus.APPROVED,
  NcrStatus.IN_PROGRESS,
  NcrStatus.PENDING_QC,
  NcrStatus.CLOSED,
  NcrStatus.REJECTED,
]);

/**
 * NCR (phiếu không phù hợp) — 1 NCR = 1 sản phẩm. `ngQty` là SL hàng lỗi; `reworkQty`/`remakeQty`
 * là phần được sửa chữa / làm mới, phần còn lại (`ngQty − reworkQty − remakeQty`) chỉ ghi nhận.
 * `orderId` chỉ có khi cần tạo LSX phụ (NCR-NB lấy từ LSX gốc, NCR-KH do user chọn SO).
 */
export const ncrs = pgTable(
  'ncrs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: varchar('code', { length: 50 }).notNull().unique(),
    type: ncrTypeEnum('type').notNull(),
    originType: ncrOriginTypeEnum('origin_type').notNull(),
    status: ncrStatusEnum('status').notNull().default(NcrStatus.OPEN),
    qualityInspectionId: uuid('quality_inspection_id').references(
      (): AnyPgColumn => qualityInspections.id,
      { onDelete: 'restrict' },
    ),
    inventoryReceiptId: uuid('inventory_receipt_id').references(
      (): AnyPgColumn => inventoryReceipts.id,
      { onDelete: 'restrict' },
    ),
    productionJobId: uuid('production_job_id').references(
      () => productionJobs.id,
      { onDelete: 'restrict' },
    ),
    productionJobOperationId: uuid('production_job_operation_id').references(
      () => productionJobOperations.id,
      { onDelete: 'restrict' },
    ),
    parentNcrId: uuid('parent_ncr_id').references((): AnyPgColumn => ncrs.id, {
      onDelete: 'set null',
    }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => items.id, { onDelete: 'restrict' }),
    partnerId: uuid('partner_id').references(() => businessPartners.id, {
      onDelete: 'restrict',
    }),
    orderId: uuid('order_id').references(() => orders.id, {
      onDelete: 'restrict',
    }),
    departmentId: uuid('department_id').references(() => departments.id, {
      onDelete: 'restrict',
    }),
    ngQty: numeric('ng_qty', { precision: 18, scale: 4, mode: 'number' })
      .notNull()
      .default(0),
    // Ngăn tồn của dòng phiếu nhập bị đếm thiếu (NCR nguồn `RECEIPT`); NCR khác luôn là `OK`.
    qualityStatus: stockQualityStatusEnum('quality_status')
      .notNull()
      .default(StockQualityStatus.OK),
    reworkQty: numeric('rework_qty', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    remakeQty: numeric('remake_qty', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    // Chấp nhận đặc biệt (NCR công đoạn): SL chuyển từ NG sang đạt khi duyệt.
    specialAcceptQty: numeric('special_accept_qty', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    // Làm mới cụm (NCR công đoạn): SL Job phụ đã trả về, chuyển từ NG sang đạt ở công đoạn NG của
    // Job gốc (`returnRemadeQuantity`); không vượt `remakeQty`.
    returnedQty: numeric('returned_qty', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    reworkOperationIds: uuid('rework_operation_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    defectDescription: varchar('defect_description', { length: 1000 }),
    rootCause: text('root_cause'),
    correctiveAction: text('corrective_action'),
    preventiveAction: text('preventive_action'),
    rejectionReason: varchar('rejection_reason', { length: 1000 }),
    submittedBy: uuid('submitted_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    submittedAt: timestamp('submitted_at'),
    approvedBy: uuid('approved_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    approvedAt: timestamp('approved_at'),
    closedAt: timestamp('closed_at'),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('idx_ncrs_status').on(table.status),
    index('idx_ncrs_type').on(table.type),
    index('idx_ncrs_quality_inspection_id').on(table.qualityInspectionId),
    index('idx_ncrs_inventory_receipt_id').on(table.inventoryReceiptId),
    index('idx_ncrs_production_job_id').on(table.productionJobId),
    index('idx_ncrs_item_id').on(table.itemId),
    index('idx_ncrs_partner_id').on(table.partnerId),
    index('idx_ncrs_order_id').on(table.orderId),
    index('idx_ncrs_department_id').on(table.departmentId),
    index('idx_ncrs_parent_ncr_id').on(table.parentNcrId),
    index('idx_ncrs_production_job_operation_id').on(
      table.productionJobOperationId,
    ),
    index('idx_ncrs_created_at').on(table.createdAt),
    check(
      'chk_ncrs_quantities',
      sql`ng_qty >= 0 AND rework_qty >= 0 AND remake_qty >= 0 AND special_accept_qty >= 0 AND rework_qty + remake_qty + special_accept_qty <= ng_qty AND returned_qty >= 0 AND returned_qty <= remake_qty`,
    ),
    check(
      'chk_ncrs_partner_requires_partner',
      sql`type <> 'PARTNER' OR partner_id IS NOT NULL`,
    ),
  ],
);

export type NcrSelect = typeof ncrs.$inferSelect;
