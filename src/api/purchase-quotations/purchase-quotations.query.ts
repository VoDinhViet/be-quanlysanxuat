import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';

import type { Database } from '../../database/database.type.js';
import {
  PurchaseOrderStatus,
  purchaseOrderItems,
  purchaseOrders,
  purchaseRequestItems,
} from '../../database/schemas/index.js';

export function lastPurchaseQuery(
  db: Database,
  itemIds: string[],
  supplierIds?: string[],
) {
  return db
    .selectDistinctOn(
      [purchaseRequestItems.itemId, purchaseOrders.supplierId],
      {
        itemId: purchaseRequestItems.itemId,
        supplierId: purchaseOrders.supplierId,
        unitPrice: purchaseOrderItems.unitPrice,
        orderDate: purchaseOrders.orderDate,
        currency: purchaseOrders.currency,
      },
    )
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
        eq(purchaseOrders.status, PurchaseOrderStatus.ORDERED),
        isNotNull(purchaseOrderItems.unitPrice),
        inArray(purchaseRequestItems.itemId, itemIds),
        supplierIds
          ? inArray(purchaseOrders.supplierId, supplierIds)
          : undefined,
      ),
    )
    .orderBy(
      purchaseRequestItems.itemId,
      purchaseOrders.supplierId,
      desc(purchaseOrders.orderDate),
    );
}
