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
  TODAY,
} from '../../common/summary/summary.sql.js';
import type { Database } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  inventoryReceiptItems,
  inventoryReceipts,
  InventoryReceiptType,
  purchaseOrderItems,
  purchaseOrders,
  PurchaseOrderStatus,
  suppliers,
} from '../../database/schemas/index.js';
import type { GetOverduePurchaseOrdersReq } from './schemas/get-overdue-purchase-orders.req.schema.js';
import type { GetPurchaseOrderSupplierValueSummaryReq } from './schemas/get-purchase-order-supplier-value-summary.req.schema.js';
import { toVndSql } from '../orders/orders.query.js';
import { isOpenPurchaseOrder } from './purchase-orders.predicate.js';
import { orderAggregateSubquery } from './purchase-orders.query.js';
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

  // Nhận hàng tính từ phiếu nhập mua đã ghi sổ; phiếu trả hàng chưa trừ vào số đã nhận
  getOverduePurchaseOrders(
    query: GetOverduePurchaseOrdersReq,
  ): Promise<OverduePurchaseOrderRes[]> {
    const orderedLines = this.orderedQuantityByPurchaseOrder();
    const receivedLines = this.postedReceivedQuantityByPurchaseOrder();
    const receivedQuantity = sql<number>`coalesce(${receivedLines.quantity}, 0)`;

    return this.db
      .select({
        id: purchaseOrders.id,
        code: purchaseOrders.code,
        supplierName: suppliers.name,
        expectedDate: asText(purchaseOrders.expectedDate),
        daysOverdue: daysSince(purchaseOrders.expectedDate),
        orderedQuantity: asNumber(orderedLines.quantity),
        receivedQuantity: asNumber(receivedQuantity),
      })
      .from(purchaseOrders)
      .innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
      .innerJoin(
        orderedLines,
        eq(orderedLines.purchaseOrderId, purchaseOrders.id),
      )
      .leftJoin(
        receivedLines,
        eq(receivedLines.purchaseOrderId, purchaseOrders.id),
      )
      .where(
        and(
          isOpenPurchaseOrder(),
          sql`${purchaseOrders.expectedDate} < ${TODAY}`,
          sql`${receivedQuantity} < ${orderedLines.quantity}`,
        ),
      )
      .orderBy(asc(purchaseOrders.expectedDate), asc(purchaseOrders.code))
      .limit(limitOf(query));
  }

  // Alias khác nhau giữa hai subquery vì Drizzle in cột alias không kèm tên bảng con: trùng tên
  // thì SQL báo mơ hồ
  private orderedQuantityByPurchaseOrder() {
    return this.db
      .select({
        purchaseOrderId: purchaseOrderItems.purchaseOrderId,
        quantity: sql<number>`sum(${purchaseOrderItems.quantity})`.as(
          'ordered_quantity',
        ),
      })
      .from(purchaseOrderItems)
      .groupBy(purchaseOrderItems.purchaseOrderId)
      .as('ordered');
  }

  private postedReceivedQuantityByPurchaseOrder() {
    return this.db
      .select({
        purchaseOrderId: purchaseOrderItems.purchaseOrderId,
        quantity: sql<number>`sum(${inventoryReceiptItems.quantity})`.as(
          'received_quantity',
        ),
      })
      .from(inventoryReceipts)
      .innerJoin(
        inventoryReceiptItems,
        eq(inventoryReceiptItems.receiptId, inventoryReceipts.id),
      )
      .innerJoin(
        purchaseOrderItems,
        eq(purchaseOrderItems.id, inventoryReceiptItems.purchaseOrderItemId),
      )
      .where(
        and(
          eq(inventoryReceipts.status, InventoryDocumentStatus.POSTED),
          eq(inventoryReceipts.receiptType, InventoryReceiptType.PURCHASE),
        ),
      )
      .groupBy(purchaseOrderItems.purchaseOrderId)
      .as('received');
  }
}
