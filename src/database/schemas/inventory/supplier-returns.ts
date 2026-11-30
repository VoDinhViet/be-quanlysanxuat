import { relations, sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  numeric,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import {
  InventoryDocumentStatus,
  inventoryDocumentStatusEnum,
} from './inventory-documents';
import { inventoryReceiptItems } from './inventory-receipt-items';
import { inventoryReceipts } from './inventory-receipts';
import { outsourcingReceiptItems } from './outsourcing-receipt-items';
import { outsourcingReceipts } from './outsourcing-receipts';
import { supplierReturnFiles } from './supplier-return-files';
import { items } from '../items/items';
import { purchaseOrders } from '../purchasing/purchase-orders';
import { qualityInspectionTypeEnum } from '../quality/quality-enums';
import { qualityInspectionResults } from '../quality/quality-inspection-results';
import { qualityInspections } from '../quality/quality-inspections';
import { suppliers } from '../suppliers/suppliers';
import { users } from '../identity-access/users';

/**
 * Phiếu trả NCC — bảng phẳng, 1 phiếu = đúng 1 dòng vật tư (không có bảng con). Chỉ sinh `DRAFT`
 * tự động từ `IqcService.confirmIqc` khi QC chọn disposition SORT/RETURN
 * (`SupplierReturnsService.createFromIqcDisposition`); kho xác nhận xuất trả thì `post`
 * (`DRAFT → POSTED`). Chưa có `cancel`: huỷ phiếu đã `POSTED` cần đường mở lại IQC liên kết.
 * Xem `docs/CODEMAPS/inventory.md`.
 */
export const supplierReturns = pgTable(
  'supplier_returns',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: varchar('code', { length: 50 }).notNull().unique(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    // NULL khi trả node COMPONENT từ OS-IN (không phải một item): `itemCode`/`itemName` thay thế, cùng
    // quy ước `quality_inspections.itemId`.
    itemId: uuid('item_id').references(() => items.id, {
      onDelete: 'restrict',
    }),
    itemCode: varchar('item_code', { length: 50 }),
    itemName: varchar('item_name', { length: 255 }),
    quantity: numeric('quantity', {
      precision: 18,
      scale: 3,
      mode: 'number',
    }).notNull(),
    purchaseOrderId: uuid('purchase_order_id').references(
      () => purchaseOrders.id,
      { onDelete: 'set null' },
    ),
    inventoryReceiptId: uuid('inventory_receipt_id').references(
      () => inventoryReceipts.id,
      { onDelete: 'set null' },
    ),
    // Dòng phiếu nhập bị trả: khoá đúng 1 dòng khi phiếu gộp nhiều PO có cùng vật tư ở nhiều dòng.
    inventoryReceiptItemId: uuid('inventory_receipt_item_id').references(
      () => inventoryReceiptItems.id,
      { onDelete: 'set null' },
    ),
    outsourcingReceiptId: uuid('outsourcing_receipt_id').references(
      () => outsourcingReceipts.id,
      { onDelete: 'set null' },
    ),
    // Khoá đúng 1 dòng OS-IN; không suy qua cặp `(outsourcingReceiptId, itemId)` được vì node
    // COMPONENT không có `itemId`.
    outsourcingReceiptItemId: uuid('outsourcing_receipt_item_id').references(
      () => outsourcingReceiptItems.id,
      { onDelete: 'set null' },
    ),
    // Trỏ `quality_inspections` (lô kiểm) + `quality_inspection_results` (lần kiểm).
    qualityInspectionId: uuid('quality_inspection_id'),
    qualityInspectionResultId: uuid('quality_inspection_result_id'),
    qcInspectionType: qualityInspectionTypeEnum('qc_inspection_type'),
    returnDate: date('return_date', { mode: 'date' }).notNull(),
    status: inventoryDocumentStatusEnum('status')
      .notNull()
      .default(InventoryDocumentStatus.DRAFT),
    note: varchar('note', { length: 1000 }),
    postedBy: uuid('posted_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    postedAt: timestamp('posted_at'),
    // Ghi lúc `post` (kho xác nhận xuất trả); `note` sửa được khi `DRAFT`. Tách cột vì hai mốc khác
    // nhau.
    postNote: varchar('post_note', { length: 500 }),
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
    index('idx_supplier_returns_supplier_id').on(table.supplierId),
    index('idx_supplier_returns_item_id').on(table.itemId),
    index('idx_supplier_returns_purchase_order_id').on(table.purchaseOrderId),
    index('idx_supplier_returns_inventory_receipt_id').on(
      table.inventoryReceiptId,
    ),
    index('idx_supplier_returns_inventory_receipt_item_id').on(
      table.inventoryReceiptItemId,
    ),
    index('idx_supplier_returns_outsourcing_receipt_id').on(
      table.outsourcingReceiptId,
    ),
    index('idx_supplier_returns_outsourcing_receipt_item_id').on(
      table.outsourcingReceiptItemId,
    ),
    index('idx_supplier_returns_quality_inspection_id').on(
      table.qualityInspectionId,
    ),
    index('idx_supplier_returns_quality_inspection_result_id').on(
      table.qualityInspectionResultId,
    ),
    index('idx_supplier_returns_status').on(table.status),
    index('idx_supplier_returns_return_date').on(table.returnDate),
    index('idx_supplier_returns_created_by').on(table.createdBy),
    check('chk_supplier_returns_quantity_positive', sql`quantity > 0`),
    // Phiếu trả NCC chỉ sinh từ nhánh IQC.
    check(
      'chk_supplier_returns_qc_inspection_type',
      sql`qc_inspection_type IS NULL OR qc_inspection_type = 'IQC'`,
    ),
    foreignKey({
      columns: [table.qualityInspectionId, table.qcInspectionType],
      foreignColumns: [
        qualityInspections.id,
        qualityInspections.inspectionType,
      ],
      name: 'fk_supplier_returns_quality_inspection_id_type',
    }).onDelete('set null'),
    foreignKey({
      columns: [table.qualityInspectionResultId, table.qcInspectionType],
      foreignColumns: [
        qualityInspectionResults.id,
        qualityInspectionResults.inspectionType,
      ],
      name: 'fk_supplier_returns_quality_inspection_result_id_type',
    }).onDelete('set null'),
  ],
);

export const supplierReturnsRelations = relations(
  supplierReturns,
  ({ one, many }) => ({
    supplier: one(suppliers, {
      fields: [supplierReturns.supplierId],
      references: [suppliers.id],
    }),
    item: one(items, {
      fields: [supplierReturns.itemId],
      references: [items.id],
    }),
    purchaseOrder: one(purchaseOrders, {
      fields: [supplierReturns.purchaseOrderId],
      references: [purchaseOrders.id],
    }),
    inventoryReceipt: one(inventoryReceipts, {
      fields: [supplierReturns.inventoryReceiptId],
      references: [inventoryReceipts.id],
    }),
    outsourcingReceipt: one(outsourcingReceipts, {
      fields: [supplierReturns.outsourcingReceiptId],
      references: [outsourcingReceipts.id],
    }),
    outsourcingReceiptItem: one(outsourcingReceiptItems, {
      fields: [supplierReturns.outsourcingReceiptItemId],
      references: [outsourcingReceiptItems.id],
    }),
    qualityInspection: one(qualityInspections, {
      fields: [supplierReturns.qualityInspectionId],
      references: [qualityInspections.id],
    }),
    qualityInspectionResult: one(qualityInspectionResults, {
      fields: [supplierReturns.qualityInspectionResultId],
      references: [qualityInspectionResults.id],
    }),
    creatorBy: one(users, {
      fields: [supplierReturns.createdBy],
      references: [users.id],
    }),
    posterBy: one(users, {
      fields: [supplierReturns.postedBy],
      references: [users.id],
    }),
    files: many(supplierReturnFiles),
  }),
);

export type SupplierReturnSelect = typeof supplierReturns.$inferSelect;
