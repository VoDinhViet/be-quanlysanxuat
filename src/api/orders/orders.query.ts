import {
  and,
  eq,
  inArray,
  isNotNull,
  sql,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm';

import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  inventoryTransactions,
  orders,
  OutboundOrderInvoiceStatus,
  outboundOrderItems,
  outboundOrders,
  OutboundOrderStatus,
  OrderStatus,
} from '../../database/schemas/index.js';

export function issuedQuantityByOrderItemIdSubquery(
  db: Database | DbTransaction,
  orderItemIds?: SQLWrapper,
) {
  return db
    .select({
      orderItemId: inventoryTransactions.orderItemId,
      issuedQty: sql<number>`sum(-${inventoryTransactions.quantity})`
        .mapWith(Number)
        .as('issued_qty'),
    })
    .from(inventoryTransactions)
    .where(
      orderItemIds
        ? inArray(inventoryTransactions.orderItemId, orderItemIds)
        : isNotNull(inventoryTransactions.orderItemId),
    )
    .groupBy(inventoryTransactions.orderItemId)
    .as('issued_qty_by_order_item');
}

export function invoicesByOrderItemIdSubquery(db: Database | DbTransaction) {
  return db
    .select({
      orderItemId: outboundOrderItems.orderItemId,
      invoiceNumbers:
        sql<string>`string_agg(distinct ${outboundOrders.invoiceNo}, ', ' order by ${outboundOrders.invoiceNo})`.as(
          'invoice_numbers',
        ),
      latestInvoiceDate: sql<Date | null>`max(${outboundOrders.invoiceDate})`
        .mapWith(outboundOrders.invoiceDate)
        .as('latest_invoice_date'),
    })
    .from(outboundOrderItems)
    .innerJoin(
      outboundOrders,
      eq(outboundOrders.id, outboundOrderItems.outboundOrderId),
    )
    .where(
      and(
        eq(outboundOrders.status, OutboundOrderStatus.DELIVERED),
        eq(outboundOrders.invoiceStatus, OutboundOrderInvoiceStatus.ISSUED),
      ),
    )
    .groupBy(outboundOrderItems.orderItemId)
    .as('invoices_by_order_item');
}

export function toVndSql(
  column: SQLWrapper,
  exchangeRate: SQLWrapper = orders.exchangeRate,
): SQL<number> {
  return sql<number>`round(${column} * ${exchangeRate}, 2)`;
}

export const RUNNING_ORDER_STATUSES = [
  OrderStatus.AWAITING_PRODUCTION,
  OrderStatus.IN_PROGRESS,
];
