import {
  index,
  numeric,
  pgEnum,
  pgTable,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import { inventoryReceiptItems } from '../inventory/inventory-receipt-items.js';
import { inventoryReceipts } from '../inventory/inventory-receipts.js';
import { supplierReturns } from '../inventory/supplier-returns.js';
import { paymentRequests } from './payment-requests.js';
import { purchaseOrders } from './purchase-orders.js';

export enum PaymentRequestItemType {
  RECEIPT = 'RECEIPT',
  SUPPLIER_RETURN = 'SUPPLIER_RETURN',
  RECEIPT_CORRECTION = 'RECEIPT_CORRECTION',
  OTHER_COST = 'OTHER_COST',
  ADVANCE_PAYMENT = 'ADVANCE_PAYMENT',
}

export const paymentRequestItemTypeEnum = pgEnum('payment_request_item_type', [
  PaymentRequestItemType.RECEIPT,
  PaymentRequestItemType.SUPPLIER_RETURN,
  PaymentRequestItemType.RECEIPT_CORRECTION,
  PaymentRequestItemType.OTHER_COST,
  PaymentRequestItemType.ADVANCE_PAYMENT,
]);

/**
 * Một dòng tiền của yêu cầu thanh toán, chốt lúc thêm vào. Dòng của YCTT đã huỷ được giữ làm lịch
 * sử và không tính vào SL đã đề nghị.
 *
 * Rules:
 * - Dòng hàng (`RECEIPT`, `SUPPLIER_RETURN`, `RECEIPT_CORRECTION`) gắn một dòng phiếu nhập;
 *   `billedQuantity` theo ĐVBG nếu dòng PO có, âm ở khoản phải trừ.
 * - `OTHER_COST`, `ADVANCE_PAYMENT` gắn PO, không có số lượng; `ADVANCE_PAYMENT` là số âm.
 */
export const paymentRequestItems = pgTable(
  'payment_request_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    paymentRequestId: uuid('payment_request_id')
      .notNull()
      .references(() => paymentRequests.id, { onDelete: 'cascade' }),
    itemType: paymentRequestItemTypeEnum('item_type').notNull(),
    purchaseOrderId: uuid('purchase_order_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'restrict' }),
    inventoryReceiptId: uuid('inventory_receipt_id').references(
      () => inventoryReceipts.id,
      { onDelete: 'restrict' },
    ),
    inventoryReceiptItemId: uuid('inventory_receipt_item_id').references(
      () => inventoryReceiptItems.id,
      { onDelete: 'restrict' },
    ),
    supplierReturnId: uuid('supplier_return_id').references(
      () => supplierReturns.id,
      { onDelete: 'set null' },
    ),
    billedQuantity: numeric('billed_quantity', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }),
    unitPrice: numeric('unit_price', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }),
    vatPercent: numeric('vat_percent', {
      precision: 7,
      scale: 4,
      mode: 'number',
    }),
    subtotal: numeric('subtotal', { precision: 18, scale: 4, mode: 'number' })
      .notNull()
      .default(0),
    vatAmount: numeric('vat_amount', {
      precision: 18,
      scale: 4,
      mode: 'number',
    })
      .notNull()
      .default(0),
    amount: numeric('amount', {
      precision: 18,
      scale: 4,
      mode: 'number',
    }).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_payment_request_items_payment_request_id').on(
      table.paymentRequestId,
    ),
    index('idx_payment_request_items_purchase_order_id').on(
      table.purchaseOrderId,
    ),
    index('idx_payment_request_items_inventory_receipt_id').on(
      table.inventoryReceiptId,
    ),
    index('idx_payment_request_items_inventory_receipt_item_id').on(
      table.inventoryReceiptItemId,
    ),
    index('idx_payment_request_items_supplier_return_id').on(
      table.supplierReturnId,
    ),
  ],
);
