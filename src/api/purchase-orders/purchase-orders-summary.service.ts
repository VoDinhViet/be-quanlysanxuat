import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, sql } from 'drizzle-orm';

import { limitOf } from '../../common/summary/summary.dto.js';
import {
  asNumber,
  asText,
  dateRangeConditions,
  daysSince,
  equalsText,
} from '../../common/summary/summary.sql.js';
import type { Database } from '../../database/database.type.js';
import {
  purchaseOrders,
  PurchaseOrderStatus,
  suppliers,
} from '../../database/schemas/index.js';
import type { GetOverduePurchaseOrdersReq } from './schemas/get-overdue-purchase-orders.req.schema.js';
import type { GetPurchaseOrderSupplierValueSummaryReq } from './schemas/get-purchase-order-supplier-value-summary.req.schema.js';
import { toVndSql } from '../orders/orders.query.js';
import { isOverduePurchaseOrder } from './purchase-orders.predicate.js';
import {
  orderAggregateSubquery,
  orderReceivedQuantitySubquery,
} from './purchase-orders.query.js';
import type { OverduePurchaseOrderRes } from './schemas/overdue-purchase-order.res.schema.js';
import type { PurchaseOrderSupplierValueRes } from './schemas/purchase-order-supplier-value.res.schema.js';

@Injectable()
export class PurchaseOrdersSummaryService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  getSupplierValueSummary(
    query: GetPurchaseOrderSupplierValueSummaryReq,
  ): Promise<PurchaseOrderSupplierValueRes[]> {
    const orderedAgg = orderAggregateSubquery(this.db);
    // Gộp nhiều PO khác tiền tệ nên quy từng đơn về VND rồi mới cộng.
    const totalValue = sql<number>`sum(${toVndSql(orderedAgg.totalAmount, purchaseOrders.exchangeRate)})::float8`;

    return this.db
      .select({
        supplierId: suppliers.id,
        supplierName: suppliers.name,
        totalValue,
        orderCount: sql<number>`count(*)::int`,
      })
      .from(purchaseOrders)
      .innerJoin(orderedAgg, eq(orderedAgg.purchaseOrderId, purchaseOrders.id))
      .innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
      .where(
        and(
          equalsText(
            purchaseOrders.status,
            query.status ?? PurchaseOrderStatus.ORDERED,
          ),
          ...dateRangeConditions(sql`${purchaseOrders.orderDate}`, query),
        ),
      )
      .groupBy(suppliers.id, suppliers.name)
      .orderBy(desc(totalValue), asc(suppliers.name))
      .limit(limitOf(query));
  }

  // Nhận hàng tính từ phiếu nhập đã ghi sổ trừ hàng trả NCC, cùng nguồn với tiến độ PO.
  getOverduePurchaseOrders(
    query: GetOverduePurchaseOrdersReq,
  ): Promise<OverduePurchaseOrderRes[]> {
    const orderedAgg = orderAggregateSubquery(this.db);
    const receivedAgg = orderReceivedQuantitySubquery(this.db);
    const receivedQuantity = sql<number>`coalesce(${receivedAgg.receivedQuantity}, 0)`;

    return this.db
      .select({
        id: purchaseOrders.id,
        code: purchaseOrders.code,
        supplierName: suppliers.name,
        expectedDate: asText(purchaseOrders.expectedDate),
        daysOverdue: daysSince(purchaseOrders.expectedDate),
        orderedQuantity: asNumber(orderedAgg.orderedQuantity),
        receivedQuantity: asNumber(receivedQuantity),
      })
      .from(purchaseOrders)
      .innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
      .innerJoin(orderedAgg, eq(orderedAgg.purchaseOrderId, purchaseOrders.id))
      .leftJoin(receivedAgg, eq(receivedAgg.purchaseOrderId, purchaseOrders.id))
      .where(
        isOverduePurchaseOrder(orderedAgg.orderedQuantity, receivedQuantity),
      )
      .orderBy(asc(purchaseOrders.expectedDate), asc(purchaseOrders.code))
      .limit(limitOf(query));
  }
}
