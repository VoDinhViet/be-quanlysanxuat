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

export const qualityInspections = pgTable(
  'quality_inspections',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    inspectionNo: varchar('inspection_no', { length: 50 }).notNull().unique(),
    inspectionType: qualityInspectionTypeEnum('inspection_type').notNull(),

    originType: qualityInspectionOriginTypeEnum('origin_type')
      .notNull()
      .default(QualityInspectionOriginType.MANUAL),
    originId: uuid('origin_id'),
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
    completedAt: timestamp('completed_at'),
    okQty: numeric('ok_qty', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }),
    ngQty: numeric('ng_qty', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }),
    attemptCount: integer('attempt_count').notNull().default(0),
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
    uniqueIndex('uq_quality_inspections_id_type').on(
      table.id,
      table.inspectionType,
    ),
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
      'chk_quality_inspections_ok_ng_qty_pair',
      sql`(ok_qty IS NULL AND ng_qty IS NULL) OR (ok_qty IS NOT NULL AND ng_qty IS NOT NULL AND ok_qty >= 0 AND ng_qty >= 0)`,
    ),
    check(
      'chk_quality_inspections_ok_ng_qty_requires_split',
      sql`(ok_qty IS NULL AND ng_qty IS NULL) OR disposition IN ('SORT', 'ACCEPT')`,
    ),
    check(
      'chk_quality_inspections_ok_ng_qty_total',
      sql`ok_qty IS NULL OR ok_qty + ng_qty = quantity`,
    ),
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
