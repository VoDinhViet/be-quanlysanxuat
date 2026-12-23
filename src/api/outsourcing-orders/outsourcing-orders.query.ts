import { and, eq, ne, sql } from 'drizzle-orm';

import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  OutsourcingOrderStatus,
  outsourcingOrderItems,
  outsourcingOrders,
  OutsourcingReceiptStatus,
  outsourcingReceiptItems,
  outsourcingReceipts,
  QualityInspectionOriginType,
  QualityInspectionStatus,
  QualityInspectionType,
  qualityInspections,
  supplierReturns,
} from '../../database/schemas/index.js';

export const RECEIVING_STATUSES: readonly OutsourcingOrderStatus[] = [
  OutsourcingOrderStatus.SENT,
  OutsourcingOrderStatus.PARTIAL,
  OutsourcingOrderStatus.WAITING_QC,
  OutsourcingOrderStatus.COMPLETED,
];

export function sentQuantityByJobOperationSubquery(db: Database) {
  return db
    .select({
      productionJobOperationId: outsourcingOrderItems.productionJobOperationId,
      sentQuantity:
        sql<number>`coalesce(sum(${outsourcingOrderItems.quantity}), 0)`
          .mapWith(Number)
          .as('sent_quantity'),
    })
    .from(outsourcingOrderItems)
    .innerJoin(
      outsourcingOrders,
      eq(outsourcingOrders.id, outsourcingOrderItems.outsourcingOrderId),
    )
    .where(ne(outsourcingOrders.status, OutsourcingOrderStatus.CANCELLED))
    .groupBy(outsourcingOrderItems.productionJobOperationId)
    .as('sent_quantity_by_job_operation');
}

export function sentQuantityByOtherOrdersSubquery(
  db: Database,
  excludedOutsourcingOrderId: string,
) {
  return db
    .select({
      productionJobOperationId: outsourcingOrderItems.productionJobOperationId,
      sentQuantity:
        sql<number>`coalesce(sum(${outsourcingOrderItems.quantity}), 0)`
          .mapWith(Number)
          .as('sent_quantity'),
    })
    .from(outsourcingOrderItems)
    .innerJoin(
      outsourcingOrders,
      eq(outsourcingOrders.id, outsourcingOrderItems.outsourcingOrderId),
    )
    .where(
      and(
        ne(outsourcingOrders.status, OutsourcingOrderStatus.CANCELLED),
        ne(outsourcingOrders.id, excludedOutsourcingOrderId),
      ),
    )
    .groupBy(outsourcingOrderItems.productionJobOperationId)
    .as('sent_quantity_by_other_orders');
}

export function sentQuantityByOrderIdSubquery(db: Database) {
  return db
    .select({
      outsourcingOrderId: outsourcingOrderItems.outsourcingOrderId,
      totalQuantity: sql<number>`sum(${outsourcingOrderItems.quantity})`
        .mapWith(Number)
        .as('total_quantity'),
    })
    .from(outsourcingOrderItems)
    .groupBy(outsourcingOrderItems.outsourcingOrderId)
    .as('sent_quantity_by_order');
}

export function receivedQuantityByOrderIdSubquery(db: Database) {
  const receipts = db
    .select({
      outsourcingOrderId: outsourcingOrderItems.outsourcingOrderId,
      receivedQty:
        sql<number>`coalesce(sum(${outsourcingReceiptItems.quantity}), 0)`
          .mapWith(Number)
          .as('received_qty'),
    })
    .from(outsourcingOrderItems)
    .innerJoin(
      outsourcingReceiptItems,
      eq(
        outsourcingReceiptItems.outsourcingOrderItemId,
        outsourcingOrderItems.id,
      ),
    )
    .innerJoin(
      outsourcingReceipts,
      and(
        eq(
          outsourcingReceipts.id,
          outsourcingReceiptItems.outsourcingReceiptId,
        ),
        eq(outsourcingReceipts.status, OutsourcingReceiptStatus.POSTED),
      ),
    )
    .groupBy(outsourcingOrderItems.outsourcingOrderId)
    .as('order_receipts');

  const returns = db
    .select({
      outsourcingOrderId: outsourcingOrderItems.outsourcingOrderId,
      returnedQty: sql<number>`coalesce(sum(${supplierReturns.quantity}), 0)`
        .mapWith(Number)
        .as('returned_qty'),
    })
    .from(supplierReturns)
    .innerJoin(
      outsourcingReceiptItems,
      eq(outsourcingReceiptItems.id, supplierReturns.outsourcingReceiptItemId),
    )
    .innerJoin(
      outsourcingOrderItems,
      eq(
        outsourcingOrderItems.id,
        outsourcingReceiptItems.outsourcingOrderItemId,
      ),
    )
    .where(eq(supplierReturns.status, InventoryDocumentStatus.POSTED))
    .groupBy(outsourcingOrderItems.outsourcingOrderId)
    .as('order_returns');

  return db
    .select({
      outsourcingOrderId: receipts.outsourcingOrderId,
      receivedQuantity:
        sql<number>`greatest(coalesce(${receipts.receivedQty}, 0) - coalesce(${returns.returnedQty}, 0), 0)`
          .mapWith(Number)
          .as('received_quantity'),
    })
    .from(receipts)
    .leftJoin(
      returns,
      eq(returns.outsourcingOrderId, receipts.outsourcingOrderId),
    )
    .as('received_quantity_by_order');
}

async function hasPendingIqcForOrder(
  tx: DbTransaction,
  outsourcingOrderId: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ one: sql`1` })
    .from(outsourcingOrderItems)
    .innerJoin(
      outsourcingReceiptItems,
      eq(
        outsourcingReceiptItems.outsourcingOrderItemId,
        outsourcingOrderItems.id,
      ),
    )
    .innerJoin(
      outsourcingReceipts,
      and(
        eq(
          outsourcingReceipts.id,
          outsourcingReceiptItems.outsourcingReceiptId,
        ),
        eq(outsourcingReceipts.status, OutsourcingReceiptStatus.POSTED),
      ),
    )
    .innerJoin(
      qualityInspections,
      and(
        eq(
          qualityInspections.originType,
          QualityInspectionOriginType.OUTSOURCING_RECEIPT_ITEM,
        ),
        eq(qualityInspections.originId, outsourcingReceiptItems.id),
        eq(qualityInspections.inspectionType, QualityInspectionType.IQC),
        ne(qualityInspections.status, QualityInspectionStatus.COMPLETED),
      ),
    )
    .where(eq(outsourcingOrderItems.outsourcingOrderId, outsourcingOrderId))
    .limit(1);

  return !!row;
}

export async function recomputeOutsourcingOrderStatus(
  tx: DbTransaction,
  outsourcingOrderId: string,
): Promise<void> {
  const [order] = await tx
    .select({ status: outsourcingOrders.status })
    .from(outsourcingOrders)
    .where(eq(outsourcingOrders.id, outsourcingOrderId))
    .limit(1);

  if (!order || !RECEIVING_STATUSES.includes(order.status)) {
    return;
  }

  const [
    [{ sentQuantity }],
    [{ receivedQuantity: rawReceivedQuantity }],
    [{ returnedQuantity }],
  ] = await Promise.all([
    tx
      .select({
        sentQuantity:
          sql<number>`coalesce(sum(${outsourcingOrderItems.quantity}), 0)`.mapWith(
            Number,
          ),
      })
      .from(outsourcingOrderItems)
      .where(eq(outsourcingOrderItems.outsourcingOrderId, outsourcingOrderId)),
    tx
      .select({
        receivedQuantity:
          sql<number>`coalesce(sum(${outsourcingReceiptItems.quantity}), 0)`.mapWith(
            Number,
          ),
      })
      .from(outsourcingOrderItems)
      .innerJoin(
        outsourcingReceiptItems,
        eq(
          outsourcingReceiptItems.outsourcingOrderItemId,
          outsourcingOrderItems.id,
        ),
      )
      .innerJoin(
        outsourcingReceipts,
        and(
          eq(
            outsourcingReceipts.id,
            outsourcingReceiptItems.outsourcingReceiptId,
          ),
          eq(outsourcingReceipts.status, OutsourcingReceiptStatus.POSTED),
        ),
      )
      .where(eq(outsourcingOrderItems.outsourcingOrderId, outsourcingOrderId)),
    tx
      .select({
        returnedQuantity:
          sql<number>`coalesce(sum(${supplierReturns.quantity}), 0)`.mapWith(
            Number,
          ),
      })
      .from(outsourcingOrderItems)
      .innerJoin(
        outsourcingReceiptItems,
        eq(
          outsourcingReceiptItems.outsourcingOrderItemId,
          outsourcingOrderItems.id,
        ),
      )
      .innerJoin(
        supplierReturns,
        eq(
          supplierReturns.outsourcingReceiptItemId,
          outsourcingReceiptItems.id,
        ),
      )
      .where(
        and(
          eq(outsourcingOrderItems.outsourcingOrderId, outsourcingOrderId),
          eq(supplierReturns.status, InventoryDocumentStatus.POSTED),
        ),
      ),
  ]);

  const receivedQuantity = Math.max(rawReceivedQuantity - returnedQuantity, 0);

  let status: OutsourcingOrderStatus;
  if (receivedQuantity < sentQuantity) {
    status =
      receivedQuantity > 0
        ? OutsourcingOrderStatus.PARTIAL
        : OutsourcingOrderStatus.SENT;
  } else {
    const hasPendingIqc = await hasPendingIqcForOrder(tx, outsourcingOrderId);
    status = hasPendingIqc
      ? OutsourcingOrderStatus.WAITING_QC
      : OutsourcingOrderStatus.COMPLETED;
  }

  await tx
    .update(outsourcingOrders)
    .set({ status })
    .where(eq(outsourcingOrders.id, outsourcingOrderId));
}

export async function hasActiveReceiptsForOrder(
  db: Database | DbTransaction,
  outsourcingOrderId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ one: sql`1` })
    .from(outsourcingOrderItems)
    .innerJoin(
      outsourcingReceiptItems,
      eq(
        outsourcingReceiptItems.outsourcingOrderItemId,
        outsourcingOrderItems.id,
      ),
    )
    .innerJoin(
      outsourcingReceipts,
      eq(outsourcingReceipts.id, outsourcingReceiptItems.outsourcingReceiptId),
    )
    .where(
      and(
        eq(outsourcingOrderItems.outsourcingOrderId, outsourcingOrderId),
        ne(outsourcingReceipts.status, OutsourcingReceiptStatus.CANCELLED),
      ),
    )
    .limit(1);

  return !!row;
}
