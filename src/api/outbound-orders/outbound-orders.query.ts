import { and, eq, exists, inArray, ne, or, sql } from 'drizzle-orm';

import type { QualityQuantities } from '../../common/utils/quality-quantities.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  items,
  OrderItemStatus,
  orderItems,
  orders,
  OrderStatus,
  outboundOrderItems,
  outboundOrders,
  OutboundOrderStatus,
} from '../../database/schemas/index.js';
import { issuedQuantityByOrderItemIdSubquery } from '../orders/orders.query.js';

// Ba trạng thái DO đang giữ chỗ thành phẩm — giữ ngay từ lúc tạo (`DRAFT`);
// `DELIVERED`/`REJECTED`/`CANCELLED` hết giữ.
export const HOLDING_STATUSES = [
  OutboundOrderStatus.DRAFT,
  OutboundOrderStatus.PENDING_APPROVAL,
  OutboundOrderStatus.PENDING_DELIVERY,
];

/** Σ SL mọi dòng DO đang giữ chỗ, theo `itemId` — "Đã giữ" của thành phẩm bởi chứng từ giao hàng
 * (cùng khuôn `reservedQuantitySubquery`, `inventory-requisitions.query.ts`).
 * `excludeOutboundOrderId` (trang Chi tiết/Sửa) loại chính phiếu đang xem, để phiếu không trừ nhu
 * cầu của chính mình. */
export function outboundHeldQuantityByItemSubquery(
  db: Database,
  excludeOutboundOrderId?: string,
) {
  return db
    .select({
      itemId: outboundOrderItems.itemId,
      heldQuantity:
        sql<number>`sum(${outboundOrderItems.quantity} + ${outboundOrderItems.ngQuantity})`
          .mapWith(Number)
          .as('outbound_held_quantity'),
    })
    .from(outboundOrderItems)
    .innerJoin(
      outboundOrders,
      eq(outboundOrders.id, outboundOrderItems.outboundOrderId),
    )
    .where(
      and(
        inArray(outboundOrders.status, HOLDING_STATUSES),
        excludeOutboundOrderId
          ? ne(outboundOrders.id, excludeOutboundOrderId)
          : undefined,
      ),
    )
    .groupBy(outboundOrderItems.itemId)
    .as('outbound_held_by_item');
}

/** Bản `Map` của "Đã giữ" FG, tách theo ngăn tồn (OK / NG) — dùng để validate (`send`/`approve`),
 * cùng khuôn `getReservedQuantities` (`inventory-requisitions.query.ts`). `excludeOutboundOrderId`
 * loại chính phiếu đang duyệt: nó đã nằm trong "Đã giữ" lúc `PENDING_APPROVAL`, không được trừ
 * nhu cầu của mình hai lần. */
export async function getOutboundHeldQuantities(
  db: Database | DbTransaction,
  params: { itemIds: string[]; excludeOutboundOrderId?: string },
): Promise<Map<string, QualityQuantities>> {
  if (!params.itemIds.length) {
    return new Map();
  }

  const heldQuantities = await db
    .select({
      itemId: outboundOrderItems.itemId,
      okQty: sql<number>`sum(${outboundOrderItems.quantity})`.mapWith(Number),
      ngQty: sql<number>`sum(${outboundOrderItems.ngQuantity})`.mapWith(Number),
    })
    .from(outboundOrderItems)
    .innerJoin(
      outboundOrders,
      eq(outboundOrders.id, outboundOrderItems.outboundOrderId),
    )
    .where(
      and(
        inArray(outboundOrders.status, HOLDING_STATUSES),
        inArray(outboundOrderItems.itemId, params.itemIds),
        params.excludeOutboundOrderId
          ? ne(outboundOrders.id, params.excludeOutboundOrderId)
          : undefined,
      ),
    )
    .groupBy(outboundOrderItems.itemId);

  return new Map(heldQuantities.map(({ itemId, ...held }) => [itemId, held]));
}

/** Σ SL + danh sách mã đơn hàng (SO) và số PO khách nguồn của từng phiếu, cho list. Tính mọi dòng,
 * không lọc trạng thái (khác `outboundHeldQuantityByItemSubquery` chỉ tính phiếu đang giữ chỗ).
 * `orderCodes` là mảng vì 1 phiếu gộp được nhiều dòng PO khác đơn. */
export function outboundOrderSummarySubquery(db: Database) {
  return db
    .select({
      outboundOrderId: outboundOrderItems.outboundOrderId,
      totalQuantity:
        sql<number>`sum(${outboundOrderItems.quantity} + ${outboundOrderItems.ngQuantity})`
          .mapWith(Number)
          .as('total_quantity'),
      orderCodes: sql<string[]>`array_agg(distinct ${orders.code})`.as(
        'order_codes',
      ),
      // Số PO của khách (`orders.buyerPoNo`) — đơn chưa nhập PO thì không có phần tử.
      buyerPoNos: sql<
        string[]
      >`array_agg(distinct ${orders.buyerPoNo}) filter (where ${orders.buyerPoNo} is not null)`.as(
        'buyer_po_nos',
      ),
    })
    .from(outboundOrderItems)
    .innerJoin(orderItems, eq(orderItems.id, outboundOrderItems.orderItemId))
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .groupBy(outboundOrderItems.outboundOrderId)
    .as('outbound_order_summary');
}

/** PO của khách hoặc mã đơn hàng (SO) khớp `poNo` — dùng chung cho bộ lọc danh sách DO và bộ chọn
 * dòng đơn hàng chưa giao, để hai nơi cùng một luật khớp. */
export function orderPoNoMatch(poNo: string) {
  return or(
    unaccentILike(orders.buyerPoNo, containsPattern(poNo)),
    unaccentILike(orders.code, containsPattern(poNo)),
  );
}

/** Điều kiện `EXISTS` cho bộ lọc danh sách DO theo dòng: PO của khách / mã SO (`poNo`), mã hoặc tên
 * thành phẩm (`itemCode`/`itemName`) — cả ba phải khớp trên CÙNG một dòng. Lọc ở cấp phiếu bằng
 * `EXISTS` (không `JOIN`) nên không nhân bản phiếu và `count` vẫn đúng. Không có tiêu chí nào thì
 * trả `undefined` để bỏ vào `and(...)` như các điều kiện tuỳ chọn khác. */
export function outboundOrderLineMatchExists(
  db: Database,
  filter: { poNo?: string; itemCode?: string; itemName?: string },
) {
  if (!filter.poNo && !filter.itemCode && !filter.itemName) {
    return undefined;
  }

  return exists(
    db
      .select({ one: sql`1` })
      .from(outboundOrderItems)
      .innerJoin(orderItems, eq(orderItems.id, outboundOrderItems.orderItemId))
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .innerJoin(items, eq(items.id, outboundOrderItems.itemId))
      .where(
        and(
          eq(outboundOrderItems.outboundOrderId, outboundOrders.id),
          filter.poNo ? orderPoNoMatch(filter.poNo) : undefined,
          filter.itemCode
            ? unaccentILike(items.code, containsPattern(filter.itemCode))
            : undefined,
          filter.itemName
            ? unaccentILike(items.name, containsPattern(filter.itemName))
            : undefined,
        ),
      ),
  );
}

/** Với mỗi đơn bị đụng bởi lô hàng vừa giao (1 DO có thể gộp nhiều đơn cùng khách): mọi dòng
 * `order_items` còn `NORMAL` đã `issuedQty >= targetQuantity` (tính lại trong transaction, đọc
 * đúng bút toán vừa ghi) → đơn chuyển `COMPLETED`. Chỉ đóng đơn đang `IN_PROGRESS`. */
export async function closeOrdersIfFullyDelivered(
  tx: DbTransaction,
  deliveredOrderItemIds: string[],
): Promise<void> {
  const affectedOrders = await tx
    .selectDistinct({ orderId: orderItems.orderId })
    .from(orderItems)
    .where(inArray(orderItems.id, deliveredOrderItemIds));

  const issuedByItem = issuedQuantityByOrderItemIdSubquery(tx);

  for (const { orderId } of affectedOrders) {
    const orderLines = await tx
      .select({
        targetQuantity: orderItems.quantity,
        issuedQty: issuedByItem.issuedQty,
      })
      .from(orderItems)
      .leftJoin(issuedByItem, eq(issuedByItem.orderItemId, orderItems.id))
      .where(
        and(
          eq(orderItems.orderId, orderId),
          eq(orderItems.status, OrderItemStatus.NORMAL),
        ),
      );

    const fullyDelivered = orderLines.every(
      (line) => (line.issuedQty ?? 0) >= line.targetQuantity,
    );

    if (fullyDelivered) {
      await tx
        .update(orders)
        .set({ status: OrderStatus.COMPLETED, completedAt: new Date() })
        .where(
          and(
            eq(orders.id, orderId),
            eq(orders.status, OrderStatus.IN_PROGRESS),
          ),
        );
    }
  }
}
