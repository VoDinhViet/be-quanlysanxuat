import { eq, sql } from 'drizzle-orm';

import type { Database } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  outsourcingReceiptItems,
  supplierReturns,
} from '../../database/schemas/index.js';

export function totalQuantityByReceiptIdSubquery(db: Database) {
  return db
    .select({
      outsourcingReceiptId: outsourcingReceiptItems.outsourcingReceiptId,
      totalQuantity: sql<number>`sum(${outsourcingReceiptItems.quantity})`
        .mapWith(Number)
        .as('total_quantity'),
    })
    .from(outsourcingReceiptItems)
    .groupBy(outsourcingReceiptItems.outsourcingReceiptId)
    .as('total_quantity_by_receipt');
}

export function returnedQuantityByReceiptIdSubquery(db: Database) {
  return db
    .select({
      outsourcingReceiptId: outsourcingReceiptItems.outsourcingReceiptId,
      returnedQuantity: sql<number>`sum(${supplierReturns.quantity})`
        .mapWith(Number)
        .as('returned_quantity'),
    })
    .from(supplierReturns)
    .innerJoin(
      outsourcingReceiptItems,
      eq(outsourcingReceiptItems.id, supplierReturns.outsourcingReceiptItemId),
    )
    .where(eq(supplierReturns.status, InventoryDocumentStatus.POSTED))
    .groupBy(outsourcingReceiptItems.outsourcingReceiptId)
    .as('returned_quantity_by_receipt');
}

export function returnedQuantityByReceiptItemIdSubquery(db: Database) {
  return db
    .select({
      outsourcingReceiptItemId: supplierReturns.outsourcingReceiptItemId,
      returnedQuantity: sql<number>`sum(${supplierReturns.quantity})`
        .mapWith(Number)
        .as('returned_quantity'),
    })
    .from(supplierReturns)
    .where(eq(supplierReturns.status, InventoryDocumentStatus.POSTED))
    .groupBy(supplierReturns.outsourcingReceiptItemId)
    .as('returned_quantity_by_receipt_item');
}
