import { eq, sql } from 'drizzle-orm';

import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  type Currency,
  InventoryDocumentStatus,
  purchaseOrderItems,
} from '../../database/schemas/index.js';
import { getReceivedQuantityByPurchaseOrderItemId } from './purchase-order-received-quantity.query.js';
import {
  calculatePurchaseOrderAmounts,
  getBilledQuotationQuantityByPurchaseOrderItemId,
} from './purchase-orders.query.js';

const MAX_ADJUSTMENT_REASON_LENGTH = 500;

export async function setClosedLineToReceived(
  tx: DbTransaction,
  line: {
    purchaseOrderItemId: string;
    receivedQuantity: number;
    billedQuotationQuantity: number | undefined;
    adjustmentReason: string;
  },
): Promise<void> {
  await tx
    .update(purchaseOrderItems)
    .set({
      originalQuantity: sql`coalesce(${purchaseOrderItems.originalQuantity}, ${purchaseOrderItems.quantity})`,
      quantity: line.receivedQuantity,
      ...(line.billedQuotationQuantity
        ? { quotationQuantity: line.billedQuotationQuantity }
        : {}),
      quantityAdjustmentReason: line.adjustmentReason.slice(
        0,
        MAX_ADJUSTMENT_REASON_LENGTH,
      ),
    })
    .where(eq(purchaseOrderItems.id, line.purchaseOrderItemId));
}

export async function calculateSettledAmounts(
  executor: Database | DbTransaction,
  purchaseOrder: {
    currency: Currency;
    otherCost: number;
    advancePaymentAmount: number;
    items: {
      id: string;
      unitPrice: number | null;
      quotationUnit: string | null;
      vatPercent: number;
    }[];
  },
) {
  const purchaseOrderItemIds = purchaseOrder.items.map((item) => item.id);
  const quotationItemIds = purchaseOrder.items
    .filter((item) => item.quotationUnit)
    .map((item) => item.id);
  const [billedQuotationQuantityByItemId, receivedQuantityByItemId] =
    await Promise.all([
      getBilledQuotationQuantityByPurchaseOrderItemId(
        executor,
        quotationItemIds,
      ),
      getReceivedQuantityByPurchaseOrderItemId(executor, {
        purchaseOrderItemIds,
        statuses: [InventoryDocumentStatus.POSTED],
      }),
    ]);

  const settledItems = purchaseOrder.items.map((item) => {
    let settledQuantity = receivedQuantityByItemId.get(item.id) ?? 0;
    if (item.quotationUnit) {
      settledQuantity = billedQuotationQuantityByItemId.get(item.id) ?? 0;
    }

    return {
      id: item.id,
      quantity: settledQuantity,
      unitPrice: item.unitPrice,
      vatPercent: item.vatPercent,
    };
  });

  return calculatePurchaseOrderAmounts({
    ...purchaseOrder,
    items: settledItems,
  });
}
