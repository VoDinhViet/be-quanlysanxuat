import { and, eq, inArray, ne, sql } from 'drizzle-orm';

import { roundDecimal } from '../../common/utils/decimal.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  paymentRequestItems,
  paymentRequests,
  PaymentRequestStatus,
  supplierReturns,
} from '../../database/schemas/index.js';
import { getReceivedQuantityByPurchaseOrderItemId } from '../purchase-orders/purchase-order-received-quantity.query.js';
import { CONFIRMED_RECEIPT_STATUSES } from './inventory-receipts.write.js';

export async function getCorrectionRangeByReceiptItemId(
  db: Database | DbTransaction,
  lines: {
    receiptItemId: string;
    quantity: number;
    purchaseOrderItemId: string;
    orderedQuantity: number;
  }[],
): Promise<Map<string, { min: number; max: number }>> {
  if (!lines.length) {
    return new Map();
  }

  const [returnedLines, receivedByPoItemId] = await Promise.all([
    db
      .select({
        receiptItemId: supplierReturns.inventoryReceiptItemId,
        quantity: sql<number>`sum(${supplierReturns.quantity})`.mapWith(Number),
      })
      .from(supplierReturns)
      .where(
        and(
          inArray(
            supplierReturns.inventoryReceiptItemId,
            lines.map((line) => line.receiptItemId),
          ),
          ne(supplierReturns.status, InventoryDocumentStatus.CANCELLED),
        ),
      )
      .groupBy(supplierReturns.inventoryReceiptItemId),
    getReceivedQuantityByPurchaseOrderItemId(db, {
      purchaseOrderItemIds: lines.map((line) => line.purchaseOrderItemId),
      statuses: CONFIRMED_RECEIPT_STATUSES,
    }),
  ]);
  const returnedByReceiptItemId = new Map(
    returnedLines.map((returned) => [
      returned.receiptItemId,
      returned.quantity,
    ]),
  );

  return new Map(
    lines.map((line) => {
      const received = receivedByPoItemId.get(line.purchaseOrderItemId) ?? 0;
      const remaining = Math.max(line.orderedQuantity - received, 0);
      return [
        line.receiptItemId,
        {
          min: returnedByReceiptItemId.get(line.receiptItemId) ?? 0,
          max: roundDecimal(line.quantity + remaining),
        },
      ];
    }),
  );
}

export async function getPaymentLockedReceiptItemIds(
  db: Database | DbTransaction,
  receiptItemIds: string[],
): Promise<Set<string | null>> {
  if (!receiptItemIds.length) {
    return new Set();
  }

  const lockedLines = await db
    .select({ receiptItemId: paymentRequestItems.inventoryReceiptItemId })
    .from(paymentRequestItems)
    .innerJoin(
      paymentRequests,
      eq(paymentRequests.id, paymentRequestItems.paymentRequestId),
    )
    .where(
      and(
        inArray(paymentRequestItems.inventoryReceiptItemId, receiptItemIds),
        inArray(paymentRequests.status, [
          PaymentRequestStatus.PENDING,
          PaymentRequestStatus.PAID,
        ]),
      ),
    );

  return new Set(lockedLines.map((line) => line.receiptItemId));
}
