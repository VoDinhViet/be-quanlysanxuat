import { asc, eq, inArray } from 'drizzle-orm';

import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  inventoryReceiptItems,
  orders,
  productionOrders,
  purchaseOrderItems,
  purchaseRequestItems,
  purchaseRequests,
} from '../../database/schemas/index.js';

/** Nguồn hiển thị của một đề xuất mua hàng: số PO của khách (qua LSX), không có thì lý do người lập
 * (`note`) — không bao giờ hiện cả hai, cùng luật cột "PO liên quan / Lý do" của Đề xuất mua hàng. */
export function purchaseRequestSource(request: {
  note: string | null;
  productionOrder?: { order: { buyerPoNo: string | null } | null } | null;
}): string | null {
  return request.productionOrder?.order?.buyerPoNo || request.note || null;
}

/** Nguồn (PO khách / lý do mua) của từng phiếu nhập mua hàng, đi từ dòng phiếu nhập -> dòng đơn mua
 * -> dòng đề xuất -> đề xuất mua hàng. Một phiếu gom nhiều đề xuất thì có nhiều nguồn (đã khử
 * trùng); phiếu không có dòng nào gắn đơn mua không xuất hiện trong kết quả. */
export async function getPurchaseSourcesByReceiptId(
  db: Database,
  receiptIds: string[],
): Promise<Map<string, string[]>> {
  if (!receiptIds.length) {
    return new Map();
  }

  const receiptPurchaseSources = await db
    .selectDistinct({
      receiptId: inventoryReceiptItems.receiptId,
      note: purchaseRequests.note,
      buyerPoNo: orders.buyerPoNo,
    })
    .from(inventoryReceiptItems)
    .innerJoin(
      purchaseOrderItems,
      eq(purchaseOrderItems.id, inventoryReceiptItems.purchaseOrderItemId),
    )
    .innerJoin(
      purchaseRequestItems,
      eq(purchaseRequestItems.id, purchaseOrderItems.purchaseRequestItemId),
    )
    .innerJoin(
      purchaseRequests,
      eq(purchaseRequests.id, purchaseRequestItems.purchaseRequestId),
    )
    .leftJoin(
      productionOrders,
      eq(productionOrders.id, purchaseRequests.productionOrderId),
    )
    .leftJoin(orders, eq(orders.id, productionOrders.orderId))
    .where(inArray(inventoryReceiptItems.receiptId, receiptIds))
    .orderBy(
      asc(orders.buyerPoNo),
      asc(purchaseRequests.note),
      asc(inventoryReceiptItems.receiptId),
    );

  const sourcesByReceiptId = new Map<string, string[]>();
  for (const receiptSource of receiptPurchaseSources) {
    const source = receiptSource.buyerPoNo || receiptSource.note;
    if (!source) continue;

    const sources = sourcesByReceiptId.get(receiptSource.receiptId) ?? [];
    if (!sources.includes(source)) {
      sources.push(source);
    }
    sourcesByReceiptId.set(receiptSource.receiptId, sources);
  }
  return sourcesByReceiptId;
}

/** PO của từng phiếu nhập = PO của các dòng phiếu (`purchase_order_items.purchase_order_id`), đã khử
 * trùng. Phiếu không có dòng nào gắn đơn mua không xuất hiện trong kết quả. */
export async function getPurchaseOrderIdsByReceiptIds(
  db: Database | DbTransaction,
  receiptIds: string[],
): Promise<Map<string, string[]>> {
  if (!receiptIds.length) {
    return new Map();
  }

  const receiptPurchaseOrders = await db
    .selectDistinct({
      receiptId: inventoryReceiptItems.receiptId,
      purchaseOrderId: purchaseOrderItems.purchaseOrderId,
    })
    .from(inventoryReceiptItems)
    .innerJoin(
      purchaseOrderItems,
      eq(purchaseOrderItems.id, inventoryReceiptItems.purchaseOrderItemId),
    )
    .where(inArray(inventoryReceiptItems.receiptId, receiptIds))
    .orderBy(asc(purchaseOrderItems.purchaseOrderId));

  const purchaseOrderIdsByReceiptId = new Map<string, string[]>();
  for (const receiptPurchaseOrder of receiptPurchaseOrders) {
    const purchaseOrderIds =
      purchaseOrderIdsByReceiptId.get(receiptPurchaseOrder.receiptId) ?? [];
    purchaseOrderIds.push(receiptPurchaseOrder.purchaseOrderId);
    purchaseOrderIdsByReceiptId.set(
      receiptPurchaseOrder.receiptId,
      purchaseOrderIds,
    );
  }
  return purchaseOrderIdsByReceiptId;
}

/** Subquery các phiếu nhập có ít nhất một dòng thuộc `purchaseOrderId`, dùng cho `inArray`. */
export function receiptIdsOfPurchaseOrder(
  db: Database | DbTransaction,
  purchaseOrderId: string,
) {
  return db
    .select({ receiptId: inventoryReceiptItems.receiptId })
    .from(inventoryReceiptItems)
    .innerJoin(
      purchaseOrderItems,
      eq(purchaseOrderItems.id, inventoryReceiptItems.purchaseOrderItemId),
    )
    .where(eq(purchaseOrderItems.purchaseOrderId, purchaseOrderId));
}
