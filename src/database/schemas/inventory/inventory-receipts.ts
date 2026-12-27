import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  pgEnum,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import {
  InventoryDocumentStatus,
  inventoryDocumentStatusEnum,
} from './inventory-documents.js';
import { businessPartners } from '../business-partners/business-partners.js';
import { SuppliedByParty, suppliedByPartyEnum } from '../items/bom-lines.js';
import { productionJobs } from '../production/production-jobs.js';
import { productionOrders } from '../production/production-orders.js';
import { purchaseRequests } from '../purchase-requests/purchase-requests.js';
import { suppliers } from '../suppliers/suppliers.js';
import { users } from '../identity-access/users.js';

export enum InventoryReceiptType {
  PURCHASE = 'PURCHASE',
  PRODUCTION = 'PRODUCTION',
  RETURN = 'RETURN',
  OTHER = 'OTHER',
}

export const inventoryReceiptTypeEnum = pgEnum('inventory_receipt_type', [
  InventoryReceiptType.PURCHASE,
  InventoryReceiptType.PRODUCTION,
  InventoryReceiptType.RETURN,
  InventoryReceiptType.OTHER,
]);

export enum ReceiptStockKind {
  MATERIAL = 'MATERIAL',
  FINISHED_GOODS = 'FINISHED_GOODS',
}

export const receiptStockKindEnum = pgEnum('receipt_stock_kind', [
  ReceiptStockKind.MATERIAL,
  ReceiptStockKind.FINISHED_GOODS,
]);

export const inventoryReceipts = pgTable(
  'inventory_receipts',
  {
    id: uuid('id')
      .default(sql`uuidv7()`)
      .primaryKey(),
    code: varchar('code', { length: 50 }).notNull().unique(),
    receiptType: inventoryReceiptTypeEnum('receipt_type').notNull(),
    stockKind: receiptStockKindEnum('stock_kind')
      .notNull()
      .default(ReceiptStockKind.MATERIAL),
    status: inventoryDocumentStatusEnum('status')
      .notNull()
      .default(InventoryDocumentStatus.DRAFT),
    requiresIqc: boolean('requires_iqc').notNull().default(false),
    receiptDate: date('receipt_date', { mode: 'date' }).notNull(),
    supplierId: uuid('supplier_id').references(() => suppliers.id, {
      onDelete: 'set null',
    }),
    partnerId: uuid('partner_id').references(() => businessPartners.id, {
      onDelete: 'set null',
    }),
    suppliedBy: suppliedByPartyEnum('supplied_by')
      .notNull()
      .default(SuppliedByParty.PURCHASED),
    purchaseRequestId: uuid('purchase_request_id').references(
      () => purchaseRequests.id,
      { onDelete: 'set null' },
    ),
    productionOrderId: uuid('production_order_id').references(
      () => productionOrders.id,
      { onDelete: 'set null' },
    ),
    productionJobId: uuid('production_job_id').references(
      () => productionJobs.id,
      { onDelete: 'set null' },
    ),
    note: varchar('note', { length: 1000 }),
    reason: varchar('reason', { length: 500 }),
    confirmedBy: uuid('confirmed_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    confirmedAt: timestamp('confirmed_at'),
    postedBy: uuid('posted_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    postedAt: timestamp('posted_at'),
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
    index('idx_inventory_receipts_status').on(table.status),
    index('idx_inventory_receipts_receipt_type').on(table.receiptType),
    index('idx_inventory_receipts_stock_kind').on(table.stockKind),
    index('idx_inventory_receipts_receipt_date').on(table.receiptDate),
    index('idx_inventory_receipts_supplier_id').on(table.supplierId),
    index('idx_inventory_receipts_partner_id').on(table.partnerId),
    index('idx_inventory_receipts_production_order_id').on(
      table.productionOrderId,
    ),
    index('idx_inventory_receipts_production_job_id').on(table.productionJobId),
    index('idx_inventory_receipts_created_by').on(table.createdBy),
    index('idx_inventory_receipts_purchase_request_id').on(
      table.purchaseRequestId,
    ),
    index('idx_inventory_receipts_confirmed_by').on(table.confirmedBy),
    index('idx_inventory_receipts_posted_by').on(table.postedBy),
    check(
      'chk_inventory_receipts_supplier_partner_exclusive',
      sql`NOT (supplier_id IS NOT NULL AND partner_id IS NOT NULL)`,
    ),
  ],
);

export type InventoryReceiptSelect = typeof inventoryReceipts.$inferSelect;
