import { and, eq, gt, inArray, isNull, ne, notInArray, sql } from 'drizzle-orm';

import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  inventoryReceiptItems,
  inventoryReceipts,
  PurchaseOrderStatus,
  purchaseOrderItems,
  purchaseOrders,
  purchaseQuotationItemAllocations,
  purchaseQuotationItems,
  purchaseQuotations,
  PurchaseQuotationStatus,
  PurchaseRequestStatus,
  purchaseRequestItems,
  purchaseRequests,
  supplierReturns,
} from '../../database/schemas/index.js';
import {
  BlockingDocumentType,
  type BlockingDocument,
} from './types/purchase-request-archive.type.js';

/** SL đã nhập thật của một dòng đơn đặt hàng NCC (phiếu nhập `POSTED` trừ hàng đã trả NCC), tương
 * quan với `purchase_order_items` của truy vấn gọi. Cùng cách tính với
 * `getReceivedQuantityByPurchaseOrderItemId`. */
function receivedQuantityOfOrderLine(db: Database | DbTransaction) {
  const received = db
    .select({
      quantity: sql<number>`coalesce(sum(${inventoryReceiptItems.quantity}), 0)`,
    })
    .from(inventoryReceiptItems)
    .innerJoin(
      inventoryReceipts,
      eq(inventoryReceipts.id, inventoryReceiptItems.receiptId),
    )
    .where(
      and(
        eq(inventoryReceiptItems.purchaseOrderItemId, purchaseOrderItems.id),
        eq(inventoryReceipts.status, InventoryDocumentStatus.POSTED),
      ),
    );

  const returned = db
    .select({
      quantity: sql<number>`coalesce(sum(${supplierReturns.quantity}), 0)`,
    })
    .from(supplierReturns)
    .innerJoin(
      inventoryReceiptItems,
      eq(inventoryReceiptItems.id, supplierReturns.inventoryReceiptItemId),
    )
    .where(
      and(
        eq(inventoryReceiptItems.purchaseOrderItemId, purchaseOrderItems.id),
        eq(supplierReturns.status, InventoryDocumentStatus.POSTED),
      ),
    );

  return sql<number>`greatest((${received}) - (${returned}), 0)`;
}

/** Đơn đặt hàng NCC còn hiệu lực (chưa huỷ, chưa đóng sớm) mà dòng trỏ vào đề xuất còn thiếu hàng.
 *
 * Rules:
 * - Cùng điều kiện với việc chặn "Không mua" (`E125`), trừ dòng đã nhận đủ.
 * - Đơn nhận đủ vẫn `ORDERED`, không đóng (`E286`) hay huỷ (`E124`) được; nếu tính là mở thì đề
 *   xuất đã mua xong không bao giờ lưu trữ được. */
function openOrdersOfRequests(db: Database | DbTransaction) {
  return db
    .selectDistinct({
      purchaseRequestId: purchaseRequestItems.purchaseRequestId,
      id: purchaseOrders.id,
      code: purchaseOrders.code,
    })
    .from(purchaseOrderItems)
    .innerJoin(
      purchaseOrders,
      eq(purchaseOrders.id, purchaseOrderItems.purchaseOrderId),
    )
    .innerJoin(
      purchaseRequestItems,
      eq(purchaseRequestItems.id, purchaseOrderItems.purchaseRequestItemId),
    )
    .where(
      and(
        ne(purchaseOrders.status, PurchaseOrderStatus.CANCELLED),
        isNull(purchaseOrders.closedAt),
        gt(purchaseOrderItems.quantity, receivedQuantityOfOrderLine(db)),
      ),
    )
    .as('open_orders_of_requests');
}

/** Báo giá Nháp / Chờ duyệt có dòng phân bổ vào đề xuất — cùng điều kiện với `E299`: duyệt báo
 * giá đó vẫn sinh đơn đặt hàng cho dòng này. */
function pendingQuotationsOfRequests(db: Database | DbTransaction) {
  return db
    .selectDistinct({
      purchaseRequestId: purchaseRequestItems.purchaseRequestId,
      id: purchaseQuotations.id,
      code: purchaseQuotations.code,
    })
    .from(purchaseQuotationItemAllocations)
    .innerJoin(
      purchaseQuotationItems,
      eq(
        purchaseQuotationItems.id,
        purchaseQuotationItemAllocations.quotationItemId,
      ),
    )
    .innerJoin(
      purchaseQuotations,
      eq(purchaseQuotations.id, purchaseQuotationItems.quotationId),
    )
    .innerJoin(
      purchaseRequestItems,
      eq(
        purchaseRequestItems.id,
        purchaseQuotationItemAllocations.purchaseRequestItemId,
      ),
    )
    .where(
      inArray(purchaseQuotations.status, [
        PurchaseQuotationStatus.DRAFT,
        PurchaseQuotationStatus.PENDING_APPROVAL,
      ]),
    )
    .as('pending_quotations_of_requests');
}

/** Tài liệu đang giữ dòng của đề xuất, khiến đề xuất `APPROVED` chưa lưu trữ được. */
export async function findBlockingDocuments(
  db: Database | DbTransaction,
  purchaseRequestId: string,
): Promise<BlockingDocument[]> {
  const openOrders = openOrdersOfRequests(db);
  const pendingQuotations = pendingQuotationsOfRequests(db);

  const [orders, quotations] = await Promise.all([
    db
      .select({ id: openOrders.id, code: openOrders.code })
      .from(openOrders)
      .where(eq(openOrders.purchaseRequestId, purchaseRequestId)),
    db
      .select({ id: pendingQuotations.id, code: pendingQuotations.code })
      .from(pendingQuotations)
      .where(eq(pendingQuotations.purchaseRequestId, purchaseRequestId)),
  ]);

  return [
    ...quotations.map((quotation) => ({
      ...quotation,
      type: BlockingDocumentType.QUOTATION,
    })),
    ...orders.map((order) => ({
      ...order,
      type: BlockingDocumentType.PURCHASE_ORDER,
    })),
  ];
}

/** Đề xuất lưu trữ được ngay: Nháp / Từ chối, hoặc Đã duyệt không còn dòng trong báo giá / đơn
 * đặt hàng mở. Cùng luật với `findBlockingDocuments`, viết dạng điều kiện để lọc danh sách.
 * `table` là bảng gốc của truy vấn gọi (RQB đặt bí danh cho bảng gốc). */
export function archivablePurchaseRequestCondition(
  db: Database,
  table: typeof purchaseRequests,
) {
  const openOrders = openOrdersOfRequests(db);
  const pendingQuotations = pendingQuotationsOfRequests(db);

  return and(
    isNull(table.archivedAt),
    inArray(table.status, [
      PurchaseRequestStatus.DRAFT,
      PurchaseRequestStatus.REJECTED,
      PurchaseRequestStatus.APPROVED,
    ]),
    notInArray(
      table.id,
      db.select({ id: openOrders.purchaseRequestId }).from(openOrders),
    ),
    notInArray(
      table.id,
      db
        .select({ id: pendingQuotations.purchaseRequestId })
        .from(pendingQuotations),
    ),
  );
}
