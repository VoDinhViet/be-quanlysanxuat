import { and, eq, gt, inArray, isNull, ne, notInArray } from 'drizzle-orm';

import type { Database, DbTransaction } from '../../database/database.type.js';
import {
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
} from '../../database/schemas/index.js';
import { receivedQuantityOfOrderLine } from '../purchase-orders/purchase-order-received-quantity.query.js';
import {
  BlockingDocumentType,
  type BlockingDocument,
} from './types/purchase-request-archive.type.js';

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
