import { relations } from 'drizzle-orm';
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
} from './inventory-documents';
import { inventoryReceiptFiles } from './inventory-receipt-files';
import { inventoryReceiptItems } from './inventory-receipt-items';
import { clients } from '../clients/clients';
import { productionJobs } from '../production/production-jobs';
import { productionOrders } from '../production/production-orders';
import { purchaseOrders } from '../purchasing/purchase-orders';
import { purchaseRequests } from '../purchase-requests/purchase-requests';
import { suppliers } from '../suppliers/suppliers';
import { users } from '../identity-access/users';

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
  CLIENT = 'CLIENT',
}

export const inventoryReceiptAssetTypeEnum = pgEnum(
  'inventory_receipt_asset_type',
  [InventoryReceiptAssetType.COMPANY, InventoryReceiptAssetType.CLIENT],
);

/**
 * Phiếu nhập kho — header. `DRAFT` sửa/xoá tự do, không đụng tồn; chỉ `post` mới sinh
 * `inventory_transactions`/cập nhật `inventory_balances`, sau đó phiếu bất biến. `post` chạy từ
 * `PENDING_RECEIPT`, hoặc từ `PENDING_IQC`/`IQC_COMPLETED` khi mọi IQC đã `COMPLETED`
 * (`docs/CODEMAPS/inventory.md`). `supplierId`/`clientId` loại trừ lẫn nhau: nhập từ khách hàng
 * (`receiptType = RETURN`) dùng `clientId`, còn lại dùng `supplierId`.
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
    // (`chk_inventory_receipts_supplier_client_exclusive`).
    clientId: uuid('client_id').references(() => clients.id, {
      onDelete: 'set null',
    }),
    // Nhãn phân loại tài sản, chọn tay độc lập với `clientId`; không tách tồn kho theo chủ sở hữu.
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
    // Gắn phiếu với đơn mua sinh ra nó (`docs/CODEMAPS/purchasing.md`); không dùng để tính
    // tồn/bút toán.
    purchaseOrderId: uuid('purchase_order_id').references(
      () => purchaseOrders.id,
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
    index('idx_inventory_receipts_client_id').on(table.clientId),
    index('idx_inventory_receipts_production_order_id').on(
      table.productionOrderId,
    ),
    index('idx_inventory_receipts_production_job_id').on(table.productionJobId),
    index('idx_inventory_receipts_purchase_order_id').on(table.purchaseOrderId),
    index('idx_inventory_receipts_created_by').on(table.createdBy),
    index('idx_inventory_receipts_purchase_request_id').on(
      table.purchaseRequestId,
    ),
    index('idx_inventory_receipts_confirmed_by').on(table.confirmedBy),
    index('idx_inventory_receipts_posted_by').on(table.postedBy),
    check(
      'chk_inventory_receipts_supplier_client_exclusive',
      sql`NOT (supplier_id IS NOT NULL AND client_id IS NOT NULL)`,
    ),
  ],
);

export const inventoryReceiptsRelations = relations(
  inventoryReceipts,
  ({ one, many }) => ({
    supplier: one(suppliers, {
      fields: [inventoryReceipts.supplierId],
      references: [suppliers.id],
    }),
    client: one(clients, {
      fields: [inventoryReceipts.clientId],
      references: [clients.id],
    }),
    purchaseRequest: one(purchaseRequests, {
      fields: [inventoryReceipts.purchaseRequestId],
      references: [purchaseRequests.id],
    }),
    productionOrder: one(productionOrders, {
      fields: [inventoryReceipts.productionOrderId],
      references: [productionOrders.id],
    }),
    productionJob: one(productionJobs, {
      fields: [inventoryReceipts.productionJobId],
      references: [productionJobs.id],
    }),
    purchaseOrder: one(purchaseOrders, {
      fields: [inventoryReceipts.purchaseOrderId],
      references: [purchaseOrders.id],
    }),
    confirmerBy: one(users, {
      fields: [inventoryReceipts.confirmedBy],
      references: [users.id],
    }),
    posterBy: one(users, {
      fields: [inventoryReceipts.postedBy],
      references: [users.id],
    }),
    creatorBy: one(users, {
      fields: [inventoryReceipts.createdBy],
      references: [users.id],
    }),
    items: many(inventoryReceiptItems),
    files: many(inventoryReceiptFiles),
  }),
);

export type InventoryReceiptSelect = typeof inventoryReceipts.$inferSelect;
