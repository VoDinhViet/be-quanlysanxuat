import { and, eq, inArray, type SQL, sql } from 'drizzle-orm';

import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  outsourcingOrderItems,
  outsourcingReceiptItems,
  outsourcingReceipts,
  OutsourcingReceiptStatus,
  supplierReturns,
} from '../../database/schemas/index.js';

function receivedOutsourcingReceiptLines(db: Database | DbTransaction) {
  const returned = db
    .select({
      quantity: sql<number>`coalesce(sum(${supplierReturns.quantity}), 0)`,
    })
    .from(supplierReturns)
    .where(
      and(
        eq(
          supplierReturns.outsourcingReceiptItemId,
          outsourcingReceiptItems.id,
        ),
        eq(supplierReturns.status, InventoryDocumentStatus.POSTED),
      ),
    );

  return db
    .select({
      outsourcingOrderItemId:
        sql<string>`${outsourcingReceiptItems.outsourcingOrderItemId}`.as(
          'received_outsourcing_order_item_id',
        ),
      quantity:
        sql<number>`greatest(${outsourcingReceiptItems.quantity} - (${returned}), 0)`.as(
          'net_received_quantity',
        ),
    })
    .from(outsourcingReceiptItems)
    .innerJoin(
      outsourcingReceipts,
      eq(outsourcingReceipts.id, outsourcingReceiptItems.outsourcingReceiptId),
    )
    .where(eq(outsourcingReceipts.status, OutsourcingReceiptStatus.POSTED))
    .as('received_outsourcing_receipt_lines');
}

export function receivedQuantityByOrderItemIdSubquery(db: Database) {
  const receivedLines = receivedOutsourcingReceiptLines(db);

  return db
    .select({
      outsourcingOrderItemId: receivedLines.outsourcingOrderItemId,
      receivedQuantity: sql<number>`sum(${receivedLines.quantity})`
        .mapWith(Number)
        .as('received_quantity'),
    })
    .from(receivedLines)
    .groupBy(receivedLines.outsourcingOrderItemId)
    .as('received_quantity_by_order_item');
}

export function receivedQuantityByOrderIdSubquery(db: Database) {
  const receivedLines = receivedOutsourcingReceiptLines(db);

  return db
    .select({
      outsourcingOrderId: outsourcingOrderItems.outsourcingOrderId,
      receivedQuantity: sql<number>`sum(${receivedLines.quantity})`
        .mapWith(Number)
        .as('received_quantity'),
    })
    .from(receivedLines)
    .innerJoin(
      outsourcingOrderItems,
      eq(outsourcingOrderItems.id, receivedLines.outsourcingOrderItemId),
    )
    .groupBy(outsourcingOrderItems.outsourcingOrderId)
    .as('received_quantity_by_order');
}

export async function getReceivedQuantityByOrderItemIds(
  db: Database | DbTransaction,
  orderItemIds: string[],
): Promise<Map<string, number>> {
  if (!orderItemIds.length) {
    return new Map();
  }

  const receivedLines = receivedOutsourcingReceiptLines(db);
  const receivedOrderLines = await db
    .select({
      outsourcingOrderItemId: receivedLines.outsourcingOrderItemId,
      quantity: sql<number>`sum(${receivedLines.quantity})`.mapWith(Number),
    })
    .from(receivedLines)
    .where(inArray(receivedLines.outsourcingOrderItemId, orderItemIds))
    .groupBy(receivedLines.outsourcingOrderItemId);

  return new Map(
    receivedOrderLines.map((orderLine) => [
      orderLine.outsourcingOrderItemId,
      orderLine.quantity,
    ]),
  );
}

export function getReceivedQuantityOfOutsourcingOrder(
  db: Database | DbTransaction,
  outsourcingOrderId: string,
): Promise<number> {
  return sumReceivedQuantity(
    db,
    eq(outsourcingOrderItems.outsourcingOrderId, outsourcingOrderId),
  );
}

export function getReceivedQuantityOfJobOperation(
  db: Database | DbTransaction,
  productionJobOperationId: string,
): Promise<number> {
  return sumReceivedQuantity(
    db,
    eq(
      outsourcingOrderItems.productionJobOperationId,
      productionJobOperationId,
    ),
  );
}

async function sumReceivedQuantity(
  db: Database | DbTransaction,
  orderItemCondition: SQL,
): Promise<number> {
  const receivedLines = receivedOutsourcingReceiptLines(db);
  const [received] = await db
    .select({
      quantity:
        sql<number>`coalesce(sum(${receivedLines.quantity}), 0)`.mapWith(
          Number,
        ),
    })
    .from(receivedLines)
    .innerJoin(
      outsourcingOrderItems,
      eq(outsourcingOrderItems.id, receivedLines.outsourcingOrderItemId),
    )
    .where(orderItemCondition);

  return received.quantity;
}
