import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';

import { moneyDecimals, roundDecimal } from '../../common/utils/decimal.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  Currency,
  InventoryDocumentStatus,
  inventoryReceiptItems,
  inventoryReceipts,
  purchaseOrderItems,
  purchaseOrders,
  supplierReturns,
} from '../../database/schemas/index.js';

export function purchaseOrderGrandTotalSql(
  orderedAgg: ReturnType<typeof orderAggregateSubquery>,
) {
  return sql<number>`coalesce(${orderedAgg.totalAmount}, 0) + coalesce(${orderedAgg.vatAmount}, 0) + ${purchaseOrders.otherCost}`.mapWith(
    Number,
  );
}

export function convertAmount(
  amount: number,
  targetCurrency: Currency,
  exchangeRate: number,
): number {
  const converted =
    targetCurrency === Currency.VND
      ? amount * exchangeRate
      : amount / exchangeRate;

  return roundDecimal(converted, moneyDecimals(targetCurrency));
}

type PurchaseOrderAmountLine = {
  quantity: number;
  unitPrice: number | null;
  quotationQuantity?: number | null;
  vatPercent: number;
};

function calculateLineAmounts<TLine extends PurchaseOrderAmountLine>(
  line: TLine,
  decimals: number,
) {
  const lineTotal = roundDecimal(
    (line.quotationQuantity ?? line.quantity) * (line.unitPrice ?? 0),
    decimals,
  );
  const vatAmount = roundDecimal((lineTotal * line.vatPercent) / 100, decimals);

  return {
    ...line,
    lineTotal,
    vatAmount,
    amountWithVat: roundDecimal(lineTotal + vatAmount, decimals),
  };
}

function sumVatByRate(
  lines: { vatPercent: number; vatAmount: number }[],
  decimals: number,
) {
  const vatAmountByPercent = new Map<number, number>();
  for (const line of lines) {
    vatAmountByPercent.set(
      line.vatPercent,
      (vatAmountByPercent.get(line.vatPercent) ?? 0) + line.vatAmount,
    );
  }

  return [...vatAmountByPercent]
    .sort(([first], [second]) => first - second)
    .map(([vatPercent, vatAmount]) => ({
      vatPercent,
      vatAmount: roundDecimal(vatAmount, decimals),
    }));
}

export function calculatePurchaseOrderAmounts<
  TLine extends PurchaseOrderAmountLine,
>(purchaseOrder: {
  currency: Currency;
  items: TLine[];
  otherCost: number;
  advancePaymentAmount: number;
}) {
  const decimals = moneyDecimals(purchaseOrder.currency);
  const items = purchaseOrder.items.map((line) =>
    calculateLineAmounts(line, decimals),
  );
  const subtotal = roundDecimal(
    items.reduce((sum, line) => sum + line.lineTotal, 0),
    decimals,
  );
  const vatAmount = roundDecimal(
    items.reduce((sum, line) => sum + line.vatAmount, 0),
    decimals,
  );
  const totalAmount = roundDecimal(
    subtotal + vatAmount + purchaseOrder.otherCost,
    decimals,
  );

  return {
    items,
    subtotal,
    vatAmount,
    vatByRate: sumVatByRate(items, decimals),
    totalAmount,
    balanceDue: Math.max(
      roundDecimal(totalAmount - purchaseOrder.advancePaymentAmount, decimals),
      0,
    ),
  };
}

export function orderAggregateSubquery(db: Database | DbTransaction) {
  const decimals = sql`case ${purchaseOrders.currency} when ${Currency.VND} then ${moneyDecimals(Currency.VND)}::int else ${moneyDecimals(Currency.USD)}::int end`;
  const lineTotal = sql`round(coalesce(${purchaseOrderItems.quotationQuantity}, ${purchaseOrderItems.quantity}) * coalesce(${purchaseOrderItems.unitPrice}, 0), ${decimals})`;

  return db
    .select({
      purchaseOrderId: purchaseOrderItems.purchaseOrderId,
      itemCount: sql<number>`count(*)`.mapWith(Number).as('item_count'),
      totalAmount: sql<number>`coalesce(sum(${lineTotal}), 0)`
        .mapWith(Number)
        .as('total_amount'),
      vatAmount:
        sql<number>`coalesce(sum(round(${lineTotal} * ${purchaseOrderItems.vatPercent} / 100, ${decimals})), 0)`
          .mapWith(Number)
          .as('vat_amount'),
      orderedQuantity: sql<number>`sum(${purchaseOrderItems.quantity})`
        .mapWith(Number)
        .as('ordered_quantity'),
    })
    .from(purchaseOrderItems)
    .innerJoin(
      purchaseOrders,
      eq(purchaseOrders.id, purchaseOrderItems.purchaseOrderId),
    )
    .groupBy(purchaseOrderItems.purchaseOrderId)
    .as('order_aggregate');
}

export function receivedQuantityOfOrderLine(db: Database | DbTransaction) {
  const received = db
    .select({
      quantity: sql<number>`coalesce(sum(${inventoryReceiptItems.quantity}), 0)`,
    })
    .from(inventoryReceiptItems)
    .innerJoin(
      inventoryReceipts,
      eq(inventoryReceipts.id, inventoryReceiptItems.receiptId),
    )
    .where(
      and(
        eq(inventoryReceiptItems.purchaseOrderItemId, purchaseOrderItems.id),
        eq(inventoryReceipts.status, InventoryDocumentStatus.POSTED),
      ),
    );

  const returned = db
    .select({
      quantity: sql<number>`coalesce(sum(${supplierReturns.quantity}), 0)`,
    })
    .from(supplierReturns)
    .innerJoin(
      inventoryReceiptItems,
      eq(inventoryReceiptItems.id, supplierReturns.inventoryReceiptItemId),
    )
    .where(
      and(
        eq(inventoryReceiptItems.purchaseOrderItemId, purchaseOrderItems.id),
        eq(supplierReturns.status, InventoryDocumentStatus.POSTED),
      ),
    );

  return sql<number>`greatest((${received}) - (${returned}), 0)`;
}

export function orderedQuantityOfOrderLine(db: Database | DbTransaction) {
  return sql<number>`case when ${purchaseOrders.closedAt} is null then ${purchaseOrderItems.quantity} else least(${purchaseOrderItems.quantity}, ${receivedQuantityOfOrderLine(db)}) end`;
}

export function orderReceivedQuantitySubquery(db: Database | DbTransaction) {
  const receipts = db
    .select({
      purchaseOrderId: purchaseOrderItems.purchaseOrderId,
      receivedQty:
        sql<number>`coalesce(sum(${inventoryReceiptItems.quantity}), 0)`
          .mapWith(Number)
          .as('received_qty'),
    })
    .from(inventoryReceiptItems)
    .innerJoin(
      inventoryReceipts,
      eq(inventoryReceipts.id, inventoryReceiptItems.receiptId),
    )
    .innerJoin(
      purchaseOrderItems,
      eq(purchaseOrderItems.id, inventoryReceiptItems.purchaseOrderItemId),
    )
    .where(eq(inventoryReceipts.status, InventoryDocumentStatus.POSTED))
    .groupBy(purchaseOrderItems.purchaseOrderId)
    .as('po_receipts');

  const returns = db
    .select({
      purchaseOrderId: supplierReturns.purchaseOrderId,
      returnedQty: sql<number>`coalesce(sum(${supplierReturns.quantity}), 0)`
        .mapWith(Number)
        .as('returned_qty'),
    })
    .from(supplierReturns)
    .where(
      and(
        isNotNull(supplierReturns.purchaseOrderId),
        eq(supplierReturns.status, InventoryDocumentStatus.POSTED),
      ),
    )
    .groupBy(supplierReturns.purchaseOrderId)
    .as('po_returns');

  return db
    .select({
      purchaseOrderId: receipts.purchaseOrderId,
      receivedQuantity:
        sql<number>`greatest(coalesce(${receipts.receivedQty}, 0) - coalesce(${returns.returnedQty}, 0), 0)`
          .mapWith(Number)
          .as('received_quantity'),
    })
    .from(receipts)
    .leftJoin(returns, eq(returns.purchaseOrderId, receipts.purchaseOrderId))
    .as('order_received_quantity_aggregate');
}

export async function getReceivedQuantityByPurchaseOrderItemId(
  db: Database | DbTransaction,
  params: {
    purchaseOrderItemIds: string[];
    statuses: InventoryDocumentStatus[];
  },
): Promise<Map<string, number>> {
  if (!params.purchaseOrderItemIds.length) {
    return new Map();
  }

  const [receivedRows, returnedRows] = await Promise.all([
    db
      .select({
        purchaseOrderItemId: inventoryReceiptItems.purchaseOrderItemId,
        received:
          sql<number>`coalesce(sum(${inventoryReceiptItems.quantity}), 0)`
            .mapWith(Number)
            .as('received'),
      })
      .from(inventoryReceiptItems)
      .innerJoin(
        inventoryReceipts,
        eq(inventoryReceipts.id, inventoryReceiptItems.receiptId),
      )
      .where(
        and(
          inArray(
            inventoryReceiptItems.purchaseOrderItemId,
            params.purchaseOrderItemIds,
          ),
          inArray(inventoryReceipts.status, params.statuses),
        ),
      )
      .groupBy(inventoryReceiptItems.purchaseOrderItemId),

    db
      .select({
        purchaseOrderItemId: inventoryReceiptItems.purchaseOrderItemId,
        returned: sql<number>`coalesce(sum(${supplierReturns.quantity}), 0)`
          .mapWith(Number)
          .as('returned'),
      })
      .from(supplierReturns)
      .innerJoin(
        inventoryReceiptItems,
        eq(inventoryReceiptItems.id, supplierReturns.inventoryReceiptItemId),
      )
      .where(
        and(
          inArray(
            inventoryReceiptItems.purchaseOrderItemId,
            params.purchaseOrderItemIds,
          ),
          eq(supplierReturns.status, InventoryDocumentStatus.POSTED),
        ),
      )
      .groupBy(inventoryReceiptItems.purchaseOrderItemId),
  ]);

  const returnedByPoItemId = new Map(
    returnedRows
      .filter(
        (row): row is { purchaseOrderItemId: string; returned: number } =>
          row.purchaseOrderItemId !== null,
      )
      .map((row) => [row.purchaseOrderItemId, row.returned]),
  );

  return new Map(
    receivedRows
      .filter(
        (row): row is { purchaseOrderItemId: string; received: number } =>
          row.purchaseOrderItemId !== null,
      )
      .map((row) => {
        const returned = returnedByPoItemId.get(row.purchaseOrderItemId) ?? 0;
        return [row.purchaseOrderItemId, Math.max(row.received - returned, 0)];
      }),
  );
}

export async function getBilledQuotationQuantityByPurchaseOrderItemId(
  db: Database | DbTransaction,
  purchaseOrderItemIds: string[],
): Promise<Map<string, number>> {
  if (!purchaseOrderItemIds.length) {
    return new Map();
  }

  const [receiptLines, returnedLines] = await Promise.all([
    db
      .select({
        receiptItemId: inventoryReceiptItems.id,
        purchaseOrderItemId: inventoryReceiptItems.purchaseOrderItemId,
        quantity: inventoryReceiptItems.quantity,
        quotationQuantity: inventoryReceiptItems.quotationQuantity,
        orderedQuantity: purchaseOrderItems.quantity,
        orderedQuotationQuantity: purchaseOrderItems.quotationQuantity,
      })
      .from(inventoryReceiptItems)
      .innerJoin(
        inventoryReceipts,
        eq(inventoryReceipts.id, inventoryReceiptItems.receiptId),
      )
      .innerJoin(
        purchaseOrderItems,
        eq(purchaseOrderItems.id, inventoryReceiptItems.purchaseOrderItemId),
      )
      .where(
        and(
          inArray(
            inventoryReceiptItems.purchaseOrderItemId,
            purchaseOrderItemIds,
          ),
          isNotNull(purchaseOrderItems.quotationUnit),
          eq(inventoryReceipts.status, InventoryDocumentStatus.POSTED),
        ),
      ),
    db
      .select({
        receiptItemId: inventoryReceiptItems.id,
        returned: sql<number>`coalesce(sum(${supplierReturns.quantity}), 0)`
          .mapWith(Number)
          .as('returned'),
      })
      .from(supplierReturns)
      .innerJoin(
        inventoryReceiptItems,
        eq(inventoryReceiptItems.id, supplierReturns.inventoryReceiptItemId),
      )
      .where(
        and(
          inArray(
            inventoryReceiptItems.purchaseOrderItemId,
            purchaseOrderItemIds,
          ),
          eq(supplierReturns.status, InventoryDocumentStatus.POSTED),
        ),
      )
      .groupBy(inventoryReceiptItems.id),
  ]);

  const returnedByReceiptItemId = new Map(
    returnedLines.map((line) => [line.receiptItemId, line.returned]),
  );

  const billedByPurchaseOrderItemId = new Map<string, number>();
  for (const line of receiptLines) {
    if (line.purchaseOrderItemId === null) continue;

    const lineReturned = returnedByReceiptItemId.get(line.receiptItemId) ?? 0;
    const acceptedRatio =
      Math.max(line.quantity - lineReturned, 0) / (line.quantity || 1);

    const grossQuotationQuantity =
      line.quotationQuantity ??
      ((line.orderedQuotationQuantity ?? 0) * line.quantity) /
        line.orderedQuantity;

    billedByPurchaseOrderItemId.set(
      line.purchaseOrderItemId,
      (billedByPurchaseOrderItemId.get(line.purchaseOrderItemId) ?? 0) +
        grossQuotationQuantity * acceptedRatio,
    );
  }

  for (const [purchaseOrderItemId, billed] of billedByPurchaseOrderItemId) {
    billedByPurchaseOrderItemId.set(purchaseOrderItemId, roundDecimal(billed));
  }

  return billedByPurchaseOrderItemId;
}
