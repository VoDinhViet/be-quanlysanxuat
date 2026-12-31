import { and, eq, inArray, isNull, lte, ne, sql, type SQL } from 'drizzle-orm';

import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  inventoryBalances,
  inventoryTransactions,
  items,
  orderItems,
  orders,
  OrderItemStatus,
  OrderStatus,
  StockQualityStatus,
} from '../../database/schemas/index.js';
import { StockStatus } from './inventory.constant.js';

export function balanceByItemSubquery(
  db: Database | DbTransaction,
  asOfDate?: Date,
) {
  if (asOfDate) {
    return db
      .select({
        itemId: inventoryTransactions.itemId,
        onHand: sql<number>`sum(${inventoryTransactions.quantity})`
          .mapWith(Number)
          .as('on_hand'),
        okOnHand:
          sql<number>`coalesce(sum(${inventoryTransactions.quantity}) filter (where ${inventoryTransactions.qualityStatus} = ${StockQualityStatus.OK}), 0)`
            .mapWith(Number)
            .as('ok_on_hand'),
        ngOnHand:
          sql<number>`coalesce(sum(${inventoryTransactions.quantity}) filter (where ${inventoryTransactions.qualityStatus} = ${StockQualityStatus.NG}), 0)`
            .mapWith(Number)
            .as('ng_on_hand'),
      })
      .from(inventoryTransactions)
      .where(lte(inventoryTransactions.transactionDate, asOfDate))
      .groupBy(inventoryTransactions.itemId)
      .as('item_on_hand');
  }

  return db
    .select({
      itemId: inventoryBalances.itemId,
      onHand: sql<number>`sum(${inventoryBalances.quantity})`
        .mapWith(Number)
        .as('on_hand'),
      okOnHand:
        sql<number>`coalesce(sum(${inventoryBalances.quantity}) filter (where ${inventoryBalances.qualityStatus} = ${StockQualityStatus.OK}), 0)`
          .mapWith(Number)
          .as('ok_on_hand'),
      ngOnHand:
        sql<number>`coalesce(sum(${inventoryBalances.quantity}) filter (where ${inventoryBalances.qualityStatus} = ${StockQualityStatus.NG}), 0)`
          .mapWith(Number)
          .as('ng_on_hand'),
    })
    .from(inventoryBalances)
    .groupBy(inventoryBalances.itemId)
    .as('item_balance');
}

export function deliveredQuantityByOrderItemSubquery(db: Database) {
  return db
    .select({
      orderItemId: inventoryTransactions.orderItemId,
      deliveredQty: sql<number>`sum(-${inventoryTransactions.quantity})`
        .mapWith(Number)
        .as('delivered_qty'),
    })
    .from(inventoryTransactions)
    .where(sql`${inventoryTransactions.orderItemId} IS NOT NULL`)
    .groupBy(inventoryTransactions.orderItemId)
    .as('delivered_by_order_item');
}

export function openOrderDemandByItemSubquery(
  db: Database,
  excludeOrderId?: string,
) {
  const deliveredByOrderItem = deliveredQuantityByOrderItemSubquery(db);

  return db
    .select({
      itemId: orderItems.itemId,
      demand:
        sql<number>`sum(greatest(${orderItems.quantity} - coalesce(${deliveredByOrderItem.deliveredQty}, 0), 0))`
          .mapWith(Number)
          .as('open_order_demand'),
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .leftJoin(
      deliveredByOrderItem,
      eq(deliveredByOrderItem.orderItemId, orderItems.id),
    )
    .where(
      and(
        eq(orderItems.status, OrderItemStatus.NORMAL),
        isNull(orders.deletedAt),
        inArray(orders.status, [
          OrderStatus.AWAITING_PRODUCTION,
          OrderStatus.IN_PROGRESS,
        ]),
        excludeOrderId ? ne(orders.id, excludeOrderId) : undefined,
      ),
    )
    .groupBy(orderItems.itemId)
    .as('open_order_demand');
}

export function stockStatusCondition(
  availableSql: () => SQL<number>,
  status: StockStatus,
) {
  switch (status) {
    case StockStatus.SHORTAGE:
      return sql`(${availableSql()}) < 0`;
    case StockStatus.WARNING:
      return sql`(${availableSql()}) >= 0 and (${availableSql()}) < ${items.minStock}`;
    case StockStatus.NORMAL:
      return sql`(${availableSql()}) >= ${items.minStock}`;
  }
}
