import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';

import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  inventoryReceiptItems,
  inventoryReceipts,
  purchaseOrderItems,
  supplierReturns,
} from '../../database/schemas/index.js';

export function receivedReceiptLines(
  db: Database | DbTransaction,
  statuses: InventoryDocumentStatus[],
) {
  const returned = db
    .select({
      quantity: sql<number>`coalesce(sum(${supplierReturns.quantity}), 0)`,
    })
    .from(supplierReturns)
    .where(
      and(
        eq(supplierReturns.inventoryReceiptItemId, inventoryReceiptItems.id),
        eq(supplierReturns.status, InventoryDocumentStatus.POSTED),
      ),
    );

  return db
    .select({
      purchaseOrderItemId:
        sql<string>`${inventoryReceiptItems.purchaseOrderItemId}`.as(
          'received_purchase_order_item_id',
        ),
      quantity:
        sql<number>`greatest(${inventoryReceiptItems.quantity} - (${returned}), 0)`.as(
          'net_received_quantity',
        ),
    })
    .from(inventoryReceiptItems)
    .innerJoin(
      inventoryReceipts,
      eq(inventoryReceipts.id, inventoryReceiptItems.receiptId),
    )
    .where(
      and(
        isNotNull(inventoryReceiptItems.purchaseOrderItemId),
        inArray(inventoryReceipts.status, statuses),
      ),
    )
    .as('received_receipt_lines');
}

export function receivedQuantityOfOrderLine(db: Database | DbTransaction) {
  const receivedLines = receivedReceiptLines(db, [
    InventoryDocumentStatus.POSTED,
  ]);
  const received = db
    .select({
      quantity: sql<number>`coalesce(sum(${receivedLines.quantity}), 0)`,
    })
    .from(receivedLines)
    .where(eq(receivedLines.purchaseOrderItemId, purchaseOrderItems.id));

  return sql<number>`(${received})`;
}

export function orderReceivedQuantitySubquery(db: Database | DbTransaction) {
  const receivedLines = receivedReceiptLines(db, [
    InventoryDocumentStatus.POSTED,
  ]);

  return db
    .select({
      purchaseOrderId: purchaseOrderItems.purchaseOrderId,
      receivedQuantity: sql<number>`sum(${receivedLines.quantity})`
        .mapWith(Number)
        .as('received_quantity'),
    })
    .from(receivedLines)
    .innerJoin(
      purchaseOrderItems,
      eq(purchaseOrderItems.id, receivedLines.purchaseOrderItemId),
    )
    .groupBy(purchaseOrderItems.purchaseOrderId)
    .as('order_received_quantity_aggregate');
}

export function receivedQuantitySubquery(db: Database | DbTransaction) {
  const receivedLines = receivedReceiptLines(db, [
    InventoryDocumentStatus.POSTED,
  ]);

  return db
    .select({
      purchaseRequestItemId: purchaseOrderItems.purchaseRequestItemId,
      receivedQuantity: sql<number>`sum(${receivedLines.quantity})`
        .mapWith(Number)
        .as('received_quantity'),
    })
    .from(receivedLines)
    .innerJoin(
      purchaseOrderItems,
      eq(purchaseOrderItems.id, receivedLines.purchaseOrderItemId),
    )
    .groupBy(purchaseOrderItems.purchaseRequestItemId)
    .as('received_quantity_aggregate');
}

export async function getReceivedQuantityByPurchaseOrderItemId(
  db: Database | DbTransaction,
  params: {
    purchaseOrderItemIds: string[];
    statuses: InventoryDocumentStatus[];
  },
): Promise<Map<string, number>> {
  if (!params.purchaseOrderItemIds.length) {
    return new Map();
  }

  const receivedLines = receivedReceiptLines(db, params.statuses);
  const receivedOrderLines = await db
    .select({
      purchaseOrderItemId: receivedLines.purchaseOrderItemId,
      quantity: sql<number>`sum(${receivedLines.quantity})`.mapWith(Number),
    })
    .from(receivedLines)
    .where(
      inArray(receivedLines.purchaseOrderItemId, params.purchaseOrderItemIds),
    )
    .groupBy(receivedLines.purchaseOrderItemId);

  return new Map(
    receivedOrderLines.map((orderLine) => [
      orderLine.purchaseOrderItemId,
      orderLine.quantity,
    ]),
  );
}
