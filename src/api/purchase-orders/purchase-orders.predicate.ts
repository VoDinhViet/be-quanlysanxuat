import { and, eq, isNull, sql, type SQLWrapper } from 'drizzle-orm';

import { TODAY } from '../../common/summary/summary.sql.js';
import {
  purchaseOrders,
  PurchaseOrderStatus,
} from '../../database/schemas/index.js';

export function isOpenPurchaseOrder() {
  return and(
    eq(purchaseOrders.status, PurchaseOrderStatus.ORDERED),
    isNull(purchaseOrders.closedAt),
  );
}

export function isOverduePurchaseOrder(
  orderedQuantity: SQLWrapper,
  receivedQuantity: SQLWrapper,
) {
  return and(
    isOpenPurchaseOrder(),
    sql`${purchaseOrders.expectedDate} < ${TODAY}`,
    sql`${receivedQuantity} < ${orderedQuantity}`,
  );
}
