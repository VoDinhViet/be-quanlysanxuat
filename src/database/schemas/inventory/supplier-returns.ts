import { sql } from 'drizzle-orm';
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
} from './inventory-documents.js';
import { inventoryReceiptItems } from './inventory-receipt-items.js';
import { inventoryReceipts } from './inventory-receipts.js';
import { outsourcingReceiptItems } from './outsourcing-receipt-items.js';
import { outsourcingReceipts } from './outsourcing-receipts.js';
import { items } from '../items/items.js';
import { purchaseOrders } from '../purchasing/purchase-orders.js';
import { qualityInspectionTypeEnum } from '../quality/quality-enums.js';
import { qualityInspectionResults } from '../quality/quality-inspection-results.js';
import { qualityInspections } from '../quality/quality-inspections.js';
import { suppliers } from '../suppliers/suppliers.js';
import { users } from '../identity-access/users.js';

export const supplierReturns = pgTable(
  'supplier_returns',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    code: varchar('code', { length: 50 }).notNull().unique(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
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
    purchaseOrderId: uuid('purchase_order_id').references(
      () => purchaseOrders.id,
      { onDelete: 'set null' },
    ),
    inventoryReceiptId: uuid('inventory_receipt_id').references(
      () => inventoryReceipts.id,
      { onDelete: 'set null' },
    ),
    inventoryReceiptItemId: uuid('inventory_receipt_item_id').references(
      () => inventoryReceiptItems.id,
      { onDelete: 'set null' },
    ),
    outsourcingReceiptId: uuid('outsourcing_receipt_id').references(
      () => outsourcingReceipts.id,
      { onDelete: 'set null' },
    ),
    outsourcingReceiptItemId: uuid('outsourcing_receipt_item_id').references(
      () => outsourcingReceiptItems.id,
      { onDelete: 'set null' },
    ),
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

export type SupplierReturnSelect = typeof supplierReturns.$inferSelect;
