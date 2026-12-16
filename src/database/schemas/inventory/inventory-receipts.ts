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
import { productionJobs } from '../production/production-jobs.js';
import { productionOrders } from '../production/production-orders.js';
import { purchaseRequests } from '../purchase-requests/purchase-requests.js';
import { suppliers } from '../suppliers/suppliers.js';
import { users } from '../identity-access/users.js';

/**
 * Nguồn nhập (cột `receipt_type`). `OTHER` = "Nhập từ khác": không có đối tác bên ngoài (không PO,
 * NCC, khách, Job), bắt buộc `reason`. Kiểm kê thừa KHÔNG đi qua đây mà ở phiếu Điều chỉnh tồn
 * (`INCREASE` + `STOCKTAKE`).
 */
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

/**
 * Phân loại kho của phiếu (cột `stock_kind`): quyết định phiếu hiện ở menu "Nhập kho" (vật tư) hay
 * "Nhập kho thành phẩm" và cần quyền `inventory:*` hay `finished-goods-receipts:*`. `PRODUCTION`
 * luôn là thành phẩm; phiếu khác là thành phẩm khi có dòng mặt hàng `FG`.
 */
export enum ReceiptStockKind {
  MATERIAL = 'MATERIAL',
  FINISHED_GOODS = 'FINISHED_GOODS',
}

export const receiptStockKindEnum = pgEnum('receipt_stock_kind', [
  ReceiptStockKind.MATERIAL,
  ReceiptStockKind.FINISHED_GOODS,
]);

export enum InventoryReceiptAssetType {
  COMPANY = 'COMPANY',
  PARTNER = 'PARTNER',
}

export const inventoryReceiptAssetTypeEnum = pgEnum(
  'inventory_receipt_asset_type',
  [InventoryReceiptAssetType.COMPANY, InventoryReceiptAssetType.PARTNER],
);

/**
 * Phiếu nhập kho — header. `DRAFT` sửa/xoá tự do, không đụng tồn; chỉ `post` mới sinh
 * `inventory_transactions`/cập nhật `inventory_balances`, sau đó phiếu bất biến. `post` chạy từ
 * `PENDING_RECEIPT`, hoặc từ `PENDING_IQC`/`IQC_COMPLETED` khi mọi IQC đã `COMPLETED`
 * (`docs/CODEMAPS/inventory.md`). `supplierId`/`partnerId` loại trừ lẫn nhau: nhập từ khách hàng
 * (`receiptType = RETURN`) dùng `partnerId`, còn lại dùng `supplierId`.
 */
export const inventoryReceipts = pgTable(
  'inventory_receipts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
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
    // Khách hàng gửi trả (`receiptType = RETURN`), loại trừ lẫn nhau với `supplierId`
    // (`chk_inventory_receipts_supplier_partner_exclusive`).
    partnerId: uuid('partner_id').references(() => businessPartners.id, {
      onDelete: 'set null',
    }),
    // Nhãn phân loại tài sản, chọn tay độc lập với `partnerId`; không tách tồn kho theo chủ sở hữu.
    assetType: inventoryReceiptAssetTypeEnum('asset_type')
      .notNull()
      .default(InventoryReceiptAssetType.COMPANY),
    purchaseRequestId: uuid('purchase_request_id').references(
      () => purchaseRequests.id,
      { onDelete: 'set null' },
    ),
    // `set null`, không `restrict`/`cascade`: LSX có thể bị hard-delete (`OrdersService.updateOrder`
    // khi huỷ SO, `ProductionOrdersService.seedPlan`); phiếu phải sống sót qua việc đó.
    productionOrderId: uuid('production_order_id').references(
      () => productionOrders.id,
      { onDelete: 'set null' },
    ),
    // `set null`, cùng lý do `productionOrderId`. Bắt buộc khi `receiptType = PRODUCTION`
    // (service-enforced, `E179`); làm neo cho gate QC (`getJobQcCoverage`).
    productionJobId: uuid('production_job_id').references(
      () => productionJobs.id,
      { onDelete: 'set null' },
    ),
    note: varchar('note', { length: 1000 }),
    // Lý do nhập: bắt buộc khi `receiptType = OTHER` (service-enforced, `E293`); `RETURN` có thể nhập
    // (FE yêu cầu khi tạo); loại khác để trống.
    reason: varchar('reason', { length: 500 }),
    // Ghi ở `confirm`, khác `postedBy`/`postedAt` (ghi ở `post`): hai mốc có thể do hai người khác
    // nhau.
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
