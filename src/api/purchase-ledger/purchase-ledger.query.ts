import { and, desc, eq, isNotNull, ne, notInArray, sql } from 'drizzle-orm';

import type { Database } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  inventoryReceiptItems,
  inventoryReceipts,
  PurchaseOrderStatus,
  purchaseOrderItems,
  purchaseOrders,
  PurchaseQuotationStatus,
  purchaseQuotationItemAllocations,
  purchaseQuotationItems,
  purchaseQuotationItemSuppliers,
  purchaseQuotations,
  supplierReturns,
  suppliers,
} from '../../database/schemas/index.js';
import { orderedQuantityOfOrderLine } from '../purchase-orders/purchase-orders.query.js';

export function orderedQuantitySubquery(db: Database) {
  return db
    .select({
      purchaseRequestItemId: purchaseOrderItems.purchaseRequestItemId,
      orderedQuantity: sql<number>`sum(${orderedQuantityOfOrderLine(db)})`
        .mapWith(Number)
        .as('ordered_quantity'),
    })
    .from(purchaseOrderItems)
    .innerJoin(
      purchaseOrders,
      eq(purchaseOrders.id, purchaseOrderItems.purchaseOrderId),
    )
    .where(eq(purchaseOrders.status, PurchaseOrderStatus.ORDERED))
    .groupBy(purchaseOrderItems.purchaseRequestItemId)
    .as('ordered_quantity_aggregate');
}

export function receivedQuantitySubquery(db: Database) {
  const receipts = db
    .select({
      purchaseRequestItemId: purchaseOrderItems.purchaseRequestItemId,
      receivedQty:
        sql<number>`coalesce(sum(${inventoryReceiptItems.quantity}), 0)`
          .mapWith(Number)
          .as('received_qty'),
    })
    .from(inventoryReceiptItems)
    .innerJoin(
      inventoryReceipts,
      eq(inventoryReceipts.id, inventoryReceiptItems.receiptId),
    )
    .innerJoin(
      purchaseOrderItems,
      eq(purchaseOrderItems.id, inventoryReceiptItems.purchaseOrderItemId),
    )
    .where(eq(inventoryReceipts.status, InventoryDocumentStatus.POSTED))
    .groupBy(purchaseOrderItems.purchaseRequestItemId)
    .as('pr_receipts');

  const returns = db
    .select({
      purchaseRequestItemId: purchaseOrderItems.purchaseRequestItemId,
      returnedQty: sql<number>`coalesce(sum(${supplierReturns.quantity}), 0)`
        .mapWith(Number)
        .as('returned_qty'),
    })
    .from(supplierReturns)
    .innerJoin(
      inventoryReceiptItems,
      eq(inventoryReceiptItems.id, supplierReturns.inventoryReceiptItemId),
    )
    .innerJoin(
      purchaseOrderItems,
      eq(purchaseOrderItems.id, inventoryReceiptItems.purchaseOrderItemId),
    )
    .where(eq(supplierReturns.status, InventoryDocumentStatus.POSTED))
    .groupBy(purchaseOrderItems.purchaseRequestItemId)
    .as('pr_returns');

  return db
    .select({
      purchaseRequestItemId: receipts.purchaseRequestItemId,
      receivedQuantity:
        sql<number>`greatest(coalesce(${receipts.receivedQty}, 0) - coalesce(${returns.returnedQty}, 0), 0)`
          .mapWith(Number)
          .as('received_quantity'),
    })
    .from(receipts)
    .leftJoin(
      returns,
      eq(returns.purchaseRequestItemId, receipts.purchaseRequestItemId),
    )
    .as('received_quantity_aggregate');
}

export function quotedQuantitySubquery(db: Database) {
  const orderedByQuotation = db
    .select({
      quotationId: purchaseOrders.quotationId,
      purchaseRequestItemId: purchaseOrderItems.purchaseRequestItemId,
      orderedQuantity: sql<number>`sum(${orderedQuantityOfOrderLine(db)})`
        .mapWith(Number)
        .as('ordered_quantity'),
    })
    .from(purchaseOrderItems)
    .innerJoin(
      purchaseOrders,
      eq(purchaseOrders.id, purchaseOrderItems.purchaseOrderId),
    )
    .where(ne(purchaseOrders.status, PurchaseOrderStatus.CANCELLED))
    .groupBy(
      purchaseOrders.quotationId,
      purchaseOrderItems.purchaseRequestItemId,
    )
    .as('ordered_by_quotation');

  return db
    .select({
      purchaseRequestItemId:
        purchaseQuotationItemAllocations.purchaseRequestItemId,
      quotedQuantity:
        sql<number>`sum(case when ${purchaseQuotations.status} = ${PurchaseQuotationStatus.APPROVED} then coalesce(${orderedByQuotation.orderedQuantity}, 0) else ${purchaseQuotationItemAllocations.quantity} end)`
          .mapWith(Number)
          .as('quoted_quantity'),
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
    .leftJoin(
      orderedByQuotation,
      and(
        eq(orderedByQuotation.quotationId, purchaseQuotations.id),
        eq(
          orderedByQuotation.purchaseRequestItemId,
          purchaseQuotationItemAllocations.purchaseRequestItemId,
        ),
      ),
    )
    .where(
      notInArray(purchaseQuotations.status, [
        PurchaseQuotationStatus.REJECTED,
        PurchaseQuotationStatus.CANCELLED,
      ]),
    )
    .groupBy(purchaseQuotationItemAllocations.purchaseRequestItemId)
    .as('quoted_quantity_aggregate');
}

export function awardedSupplierSubquery(db: Database, supplierId?: string) {
  return db
    .selectDistinctOn(
      [purchaseQuotationItemAllocations.purchaseRequestItemId],
      {
        purchaseRequestItemId:
          purchaseQuotationItemAllocations.purchaseRequestItemId,
        supplierId: suppliers.id,
        supplierCode: suppliers.code,
        supplierName: suppliers.name,
      },
    )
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
      purchaseQuotationItemSuppliers,
      and(
        eq(
          purchaseQuotationItemSuppliers.quotationItemId,
          purchaseQuotationItems.id,
        ),
        isNotNull(purchaseQuotationItemSuppliers.selectedAt),
      ),
    )
    .innerJoin(
      suppliers,
      eq(suppliers.id, purchaseQuotationItemSuppliers.supplierId),
    )
    .where(
      and(
        notInArray(purchaseQuotations.status, [
          PurchaseQuotationStatus.REJECTED,
          PurchaseQuotationStatus.CANCELLED,
        ]),
        supplierId ? eq(suppliers.id, supplierId) : undefined,
      ),
    )
    .orderBy(
      purchaseQuotationItemAllocations.purchaseRequestItemId,
      desc(purchaseQuotationItemSuppliers.selectedAt),
    )
    .as('awarded_supplier');
}
