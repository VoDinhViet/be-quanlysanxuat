import { and, eq, isNull, sql, type SQLWrapper } from 'drizzle-orm';

import { TODAY } from '../../common/summary/summary.sql.js';
import {
  purchaseOrders,
  PurchaseOrderStatus,
} from '../../database/schemas/index.js';

/** Đơn mua còn mở: đã đặt hàng và chưa đóng. */
export function isOpenPurchaseOrder() {
  return and(
    eq(purchaseOrders.status, PurchaseOrderStatus.ORDERED),
    isNull(purchaseOrders.closedAt),
  );
}

/** Đơn mua trễ hạn giao: còn mở, ngày giao dự kiến trước hôm nay (giờ VN) và chưa nhận đủ. SL nhận
 * truyền vào đã trừ hàng trả NCC. */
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
