import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  numeric,
  pgTable,
  timestamp,
  type AnyPgColumn,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { inventoryReceiptItems } from '../inventory/inventory-receipt-items.js';
import { items } from '../items/items.js';
import { productionJobOperations } from '../production/production-job-operations.js';
import { productionJobs } from '../production/production-jobs.js';
import { purchaseOrders } from '../purchasing/purchase-orders.js';
import { suppliers } from '../suppliers/suppliers.js';
import { businessPartners } from '../business-partners/business-partners.js';
import { users } from '../identity-access/users.js';
import { ncrs } from './ncrs.js';
import {
  IqcDisposition,
  OqcDisposition,
  qualityDispositionEnum,
  qualityInspectionDecisionEnum,
  qualityInspectionOriginTypeEnum,
  qualityInspectionStatusEnum,
  qualityInspectionTypeEnum,
  QualityInspectionOriginType,
  QualityInspectionStatus,
} from './quality-enums.js';

/**
 * Phiếu kiểm tra chất lượng — IQC (hàng nhập) và OQC (công đoạn của Job) dùng chung bảng qua
 * `inspectionType`. Mỗi dòng là một "case" phản chiếu lần kiểm gần nhất; từng lần kiểm nằm ở
 * `quality_inspection_results`. Chứng từ nguồn là polymorphic (`originType` + `originId`, không FK,
 * service validate); `purchaseOrderId`/`supplierId`/`partnerId`/`productionJobId`/
 * `productionJobOperationId` vẫn là FK thật vì không gộp được vào origin. Xem
 * `docs/CODEMAPS/quality.md`.
 */
export const qualityInspections = pgTable(
  'quality_inspections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    inspectionNo: varchar('inspection_no', { length: 50 }).notNull().unique(),
    inspectionType: qualityInspectionTypeEnum('inspection_type').notNull(),

    // Chứng từ nguồn (polymorphic). Phiếu nhận gia công không có cột riêng, suy qua join
    // `outsourcing_receipt_items` ở service khi cần.
    originType: qualityInspectionOriginTypeEnum('origin_type')
      .notNull()
      .default(QualityInspectionOriginType.MANUAL),
    originId: uuid('origin_id'),
    // IQC của phiếu nhập kho: dòng phiếu sinh ra phiếu IQC này. Không suy qua `(originId, itemId)`
    // được vì một phiếu gộp nhiều PO có thể có cùng vật tư trên hai dòng.
    inventoryReceiptItemId: uuid('inventory_receipt_item_id').references(
      (): AnyPgColumn => inventoryReceiptItems.id,
      { onDelete: 'set null' },
    ),

    purchaseOrderId: uuid('purchase_order_id').references(
      () => purchaseOrders.id,
      { onDelete: 'set null' },
    ),
    supplierId: uuid('supplier_id').references(() => suppliers.id, {
      onDelete: 'restrict',
    }),
    partnerId: uuid('partner_id').references(() => businessPartners.id, {
      onDelete: 'restrict',
    }),
    productionJobId: uuid('production_job_id').references(
      () => productionJobs.id,
      { onDelete: 'restrict' },
    ),
    productionJobOperationId: uuid('production_job_operation_id').references(
      () => productionJobOperations.id,
      { onDelete: 'restrict' },
    ),
    // NULL khi lô kiểm là node `COMPONENT` của Job cũ nhận về từ OS-IN (không có item); khi đó
    // `itemCode`/`itemName` là nguồn hiển thị. Các nguồn khác (kho, tay, OQC) luôn có `itemId`.
    itemId: uuid('item_id').references(() => items.id, {
      onDelete: 'restrict',
    }),
    itemCode: varchar('item_code', { length: 50 }),
    itemName: varchar('item_name', { length: 255 }),
    quantity: numeric('quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    requestedAt: timestamp('requested_at').notNull(),
    decision: qualityInspectionDecisionEnum('decision'),
    disposition: qualityDispositionEnum('disposition').$type<
      IqcDisposition | OqcDisposition
    >(),
    status: qualityInspectionStatusEnum('status')
      .notNull()
      .default(QualityInspectionStatus.DRAFT),
    reason: varchar('reason', { length: 255 }),
    note: varchar('note', { length: 1000 }),
    decisionNote: varchar('decision_note', { length: 500 }),
    dispositionNote: varchar('disposition_note', { length: 500 }),
    inspectedBy: uuid('inspected_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    startedAt: timestamp('started_at'),
    approvedBy: uuid('approved_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    approvedAt: timestamp('approved_at'),
    // Để dành: chưa có đường ghi nào.
    completedAt: timestamp('completed_at'),
    sortOkQty: numeric('sort_ok_qty', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }),
    sortNgQty: numeric('sort_ng_qty', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }),
    attemptCount: integer('attempt_count').notNull().default(0),
    // OQC lại do NCR yêu cầu (`NcrsService.requestOqc`); NULL với mọi phiếu khác.
    ncrId: uuid('ncr_id').references((): AnyPgColumn => ncrs.id, {
      onDelete: 'set null',
    }),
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
    index('idx_quality_inspections_origin').on(
      table.originType,
      table.originId,
    ),
    index('idx_quality_inspections_inventory_receipt_item_id').on(
      table.inventoryReceiptItemId,
    ),
    index('idx_quality_inspections_purchase_order_id').on(
      table.purchaseOrderId,
    ),
    index('idx_quality_inspections_supplier_id').on(table.supplierId),
    index('idx_quality_inspections_partner_id').on(table.partnerId),
    index('idx_quality_inspections_production_job_id').on(
      table.productionJobId,
    ),
    index('idx_quality_inspections_production_job_operation_id').on(
      table.productionJobOperationId,
    ),
    index('idx_quality_inspections_item_id').on(table.itemId),
    index('idx_quality_inspections_ncr_id').on(table.ncrId),
    index('idx_quality_inspections_type').on(table.inspectionType),
    index('idx_quality_inspections_status').on(table.status),
    index('idx_quality_inspections_decision').on(table.decision),
    index('idx_quality_inspections_disposition').on(table.disposition),
    index('idx_quality_inspections_requested_at').on(table.requestedAt),
    index('idx_quality_inspections_created_by').on(table.createdBy),
    index('idx_quality_inspections_inspected_by').on(table.inspectedBy),
    index('idx_quality_inspections_approved_by').on(table.approvedBy),
    // (id, inspection_type) — composite FK từ supplier_returns.qualityInspectionId.
    uniqueIndex('uq_quality_inspections_id_type').on(
      table.id,
      table.inspectionType,
    ),
    // (id, inspection_type, quantity) — composite FK 3 cột từ quality_inspection_results, giữ cho
    // 2 CHECK cross-nhánh (disposition_requires_fail/sort_qty_total) viết được trên bảng attempt.
    uniqueIndex('uq_quality_inspections_id_type_quantity').on(
      table.id,
      table.inspectionType,
      table.quantity,
    ),
    check('chk_quality_inspections_quantity_positive', sql`quantity > 0`),
    check(
      'chk_quality_inspections_disposition_requires_fail',
      sql`disposition IS NULL OR decision = 'FAIL'`,
    ),
    check(
      'chk_quality_inspections_sort_qty_pair',
      sql`(sort_ok_qty IS NULL AND sort_ng_qty IS NULL) OR (sort_ok_qty IS NOT NULL AND sort_ng_qty IS NOT NULL AND sort_ok_qty >= 0 AND sort_ng_qty >= 0)`,
    ),
    check(
      'chk_quality_inspections_sort_qty_requires_sort',
      sql`(sort_ok_qty IS NULL AND sort_ng_qty IS NULL) OR disposition = 'SORT'`,
    ),
    check(
      'chk_quality_inspections_sort_qty_total',
      sql`sort_ok_qty IS NULL OR sort_ok_qty + sort_ng_qty = quantity`,
    ),
    // `MANUAL` bắt buộc `origin_id` NULL, hai loại còn lại bắt buộc khác NULL.
    check(
      'chk_quality_inspections_origin_id_pair',
      sql`(origin_type = 'MANUAL') = (origin_id IS NULL)`,
    ),
    check(
      'chk_quality_inspections_oqc_no_supplier',
      sql`inspection_type <> 'OQC' OR supplier_id IS NULL`,
    ),
    check(
      'chk_quality_inspections_oqc_no_partner',
      sql`inspection_type <> 'OQC' OR partner_id IS NULL`,
    ),
    check(
      'chk_quality_inspections_supplier_partner_exclusive',
      sql`NOT (supplier_id IS NOT NULL AND partner_id IS NOT NULL)`,
    ),
    check(
      'chk_quality_inspections_oqc_no_iqc_fields',
      sql`inspection_type <> 'OQC' OR reason IS NULL`,
    ),
    check(
      'chk_quality_inspections_oqc_job',
      sql`inspection_type <> 'OQC' OR (production_job_id IS NOT NULL AND production_job_operation_id IS NOT NULL)`,
    ),
    check(
      'chk_quality_inspections_decision_in_use',
      sql`decision IS NULL OR decision IN ('PASS','FAIL')`,
    ),
    check(
      'chk_quality_inspections_attempt_count_non_negative',
      sql`attempt_count >= 0`,
    ),
  ],
);

export type QualityInspectionSelect = typeof qualityInspections.$inferSelect;
