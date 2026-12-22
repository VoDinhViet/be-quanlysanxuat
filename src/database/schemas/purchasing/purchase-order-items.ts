import { sql } from 'drizzle-orm';
import {
  check,
  index,
  numeric,
  pgTable,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

import { purchaseRequestItems } from '../purchase-requests/purchase-request-items.js';
import { purchaseOrders } from './purchase-orders.js';
import { purchaseQuotationItemSuppliers } from './purchase-quotation-item-suppliers.js';

/**
 * Một dòng đơn mua — SL/giá đặt mua cho một dòng đề xuất. `quotationItemSupplierId` tuỳ chọn, trỏ
 * **dòng NCC** đã chốt (không phải dòng vật tư) — đó là nơi giữ đồng thời NCC + giá đã thoả thuận
 * (`docs/CODEMAPS/purchasing.md`). Đơn mua có thể lập thẳng, không qua báo giá.
 */
export const purchaseOrderItems = pgTable(
  'purchase_order_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    purchaseOrderId: uuid('purchase_order_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'cascade' }),
    purchaseRequestItemId: uuid('purchase_request_item_id')
      .notNull()
      .references(() => purchaseRequestItems.id, { onDelete: 'restrict' }),
    quotationItemSupplierId: uuid('quotation_item_supplier_id').references(
      () => purchaseQuotationItemSuppliers.id,
      { onDelete: 'set null' },
    ),
    quantity: numeric('quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    // SL đặt trước khi đóng sớm hạ `quantity` về số đã nhận; trần khi kho điều chỉnh tăng SL nhập.
    originalQuantity: numeric('original_quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }),
    unitPrice: numeric('unit_price', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }),
    // Thuế suất của riêng dòng (VĐ10), chép từ `items.vat_percent` khi sinh PO.
    vatPercent: numeric('vat_percent', {
      precision: 7,
      scale: 4,
      mode: 'number',
    }).notNull(),
    // ĐVBG + SL báo giá chép từ NCC trúng thầu (PH-135). `quantity` vẫn là SL theo đơn vị chính
    // (tồn kho, tiến độ); thành tiền ước tính = đơn giá × (quotationQuantity ?? quantity).
    quotationUnit: varchar('quotation_unit', { length: 50 }),
    quotationQuantity: numeric('quotation_quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }),
    // Lý do khi SL đặt khác SL báo giá RFQ (vd mua gộp, tồn tối thiểu NCC) — text tự do. Khi PO
    // sinh từ duyệt RFQ, copy 1:1 từ `purchase_quotation_item_allocations.quantityAdjustmentReason`
    // của đúng phân bổ đó (`PurchaseOrdersService.createPendingOrdersFromQuotation`); PO lập thẳng
    // hoặc sửa sau thì nhập tay qua `PATCH .../items/:id`.
    quantityAdjustmentReason: varchar('quantity_adjustment_reason', {
      length: 500,
    }),
    note: varchar('note', { length: 500 }),
  },
  (table) => [
    index('idx_purchase_order_items_purchase_order_id').on(
      table.purchaseOrderId,
    ),
    index('idx_purchase_order_items_purchase_request_item_id').on(
      table.purchaseRequestItemId,
    ),
    index('idx_purchase_order_items_quotation_item_supplier_id').on(
      table.quotationItemSupplierId,
    ),

    check('chk_purchase_order_items_quantity_positive', sql`quantity > 0`),
    check(
      'chk_purchase_order_items_vat_percent',
      sql`vat_percent >= 0 AND vat_percent <= 100`,
    ),
    check(
      'chk_purchase_order_items_quotation_unit',
      sql`(quotation_unit IS NULL AND quotation_quantity IS NULL) OR (quotation_unit IS NOT NULL AND quotation_quantity > 0)`,
    ),
    check(
      'chk_purchase_order_items_unit_price',
      sql`unit_price IS NULL OR unit_price >= 0`,
    ),
  ],
);

export type PurchaseOrderItemSelect = typeof purchaseOrderItems.$inferSelect;
