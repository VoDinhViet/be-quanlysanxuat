import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  ne,
  sql,
  type SQL,
} from 'drizzle-orm';

import { moneyDecimals, roundDecimal } from '../../common/utils/decimal.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  Currency,
  InventoryDocumentStatus,
  inventoryReceiptCorrections,
  inventoryReceiptItems,
  inventoryReceipts,
  items,
  paymentRequestItems,
  paymentRequests,
  PaymentRequestStatus,
  purchaseOrderItems,
  purchaseOrders,
  purchaseRequestItems,
  supplierReturns,
  units,
} from '../../database/schemas/index.js';

export const ReceiptBillingStatus = {
  UNBILLED: 'UNBILLED',
  PARTIALLY_BILLED: 'PARTIALLY_BILLED',
  BILLED: 'BILLED',
  PAID: 'PAID',
} as const;

export type ReceiptBillingStatus =
  (typeof ReceiptBillingStatus)[keyof typeof ReceiptBillingStatus];

/**
 * Mỗi dòng phiếu nhập mua đã ghi sổ: SL được tính tiền và phần đã nằm trong YCTT chưa huỷ. Đây là
 * công thức duy nhất cho "còn chưa đề nghị" (`effectiveQuantity − billedQuantity`).
 *
 * Rules:
 * - Dòng PO có ĐVBG thì SL tính theo ĐVBG; dòng phiếu thiếu SL ĐVBG thì suy theo tỉ lệ dòng PO.
 * - Hàng trả NCC đã ghi sổ trừ theo tỉ lệ SL trả / SL nhập.
 */
export function receiptLineBillingSubquery(db: Database | DbTransaction) {
  const returned = db
    .select({
      receiptItemId: supplierReturns.inventoryReceiptItemId,
      quantity: sql<number>`sum(${supplierReturns.quantity})`
        .mapWith(Number)
        .as('returned_quantity'),
      lastSupplierReturnId:
        sql<string>`(array_agg(${supplierReturns.id} order by ${supplierReturns.postedAt} desc))[1]`.as(
          'last_supplier_return_id',
        ),
    })
    .from(supplierReturns)
    .where(
      and(
        isNotNull(supplierReturns.inventoryReceiptItemId),
        eq(supplierReturns.status, InventoryDocumentStatus.POSTED),
      ),
    )
    .groupBy(supplierReturns.inventoryReceiptItemId)
    .as('billing_returned');

  const billed = db
    .select({
      receiptItemId: paymentRequestItems.inventoryReceiptItemId,
      quantity: sql<number>`sum(${paymentRequestItems.billedQuantity})`
        .mapWith(Number)
        .as('billed_quantity_sum'),
      subtotal: sql<number>`sum(${paymentRequestItems.subtotal})`
        .mapWith(Number)
        .as('billed_subtotal_sum'),
      vatAmount: sql<number>`sum(${paymentRequestItems.vatAmount})`
        .mapWith(Number)
        .as('billed_vat_sum'),
      isAllPaid:
        sql<boolean>`bool_and(${paymentRequests.status} = ${PaymentRequestStatus.PAID})`.as(
          'is_all_paid',
        ),
    })
    .from(paymentRequestItems)
    .innerJoin(
      paymentRequests,
      eq(paymentRequests.id, paymentRequestItems.paymentRequestId),
    )
    .where(
      and(
        isNotNull(paymentRequestItems.inventoryReceiptItemId),
        ne(paymentRequests.status, PaymentRequestStatus.CANCELLED),
      ),
    )
    .groupBy(paymentRequestItems.inventoryReceiptItemId)
    .as('billing_billed');

  const effectiveQuantity = sql<number>`round(
    case when ${purchaseOrderItems.quotationUnit} is null then ${inventoryReceiptItems.quantity}
      else coalesce(${inventoryReceiptItems.quotationQuantity}, coalesce(${purchaseOrderItems.quotationQuantity}, 0) * ${inventoryReceiptItems.quantity} / ${purchaseOrderItems.quantity})
    end * coalesce(greatest(${inventoryReceiptItems.quantity} - coalesce(${returned.quantity}, 0), 0) / nullif(${inventoryReceiptItems.quantity}, 0), 0), 4)`;

  return db
    .select({
      inventoryReceiptItemId: sql<string>`${inventoryReceiptItems.id}`.as(
        'receipt_item_id',
      ),
      inventoryReceiptId: sql<string>`${inventoryReceipts.id}`.as('receipt_id'),
      receiptCode: sql<string>`${inventoryReceipts.code}`.as('receipt_code'),
      postedAt: inventoryReceipts.postedAt,
      purchaseOrderId: sql<string>`${purchaseOrders.id}`.as('order_id'),
      purchaseOrderCode: sql<string>`${purchaseOrders.code}`.as('order_code'),
      supplierId: purchaseOrders.supplierId,
      currency: purchaseOrders.currency,
      supplyCode: sql<string>`${items.code}`.as('supply_code'),
      supplyName: sql<string>`${items.name}`.as('supply_name'),
      unit: sql<string>`${units.name}`.as('unit_name'),
      quotationUnit: purchaseOrderItems.quotationUnit,
      orderedQuantity: sql<number>`${purchaseOrderItems.quantity}`
        .mapWith(Number)
        .as('line_ordered_quantity'),
      receivedQuantity: sql<number>`${inventoryReceiptItems.quantity}`
        .mapWith(Number)
        .as('line_received_quantity'),
      unitPrice: sql<number>`coalesce(${purchaseOrderItems.unitPrice}, 0)`
        .mapWith(Number)
        .as('line_unit_price'),
      vatPercent: sql<number>`${purchaseOrderItems.vatPercent}`
        .mapWith(Number)
        .as('line_vat_percent'),
      effectiveQuantity: effectiveQuantity
        .mapWith(Number)
        .as('effective_quantity'),
      billedQuantity: sql<number>`coalesce(${billed.quantity}, 0)`
        .mapWith(Number)
        .as('line_billed_quantity'),
      billedSubtotal: sql<number>`coalesce(${billed.subtotal}, 0)`
        .mapWith(Number)
        .as('line_billed_subtotal'),
      billedVatAmount: sql<number>`coalesce(${billed.vatAmount}, 0)`
        .mapWith(Number)
        .as('line_billed_vat'),
      isAllPaid: billed.isAllPaid,
      lastSupplierReturnId: returned.lastSupplierReturnId,
      isCorrected: sql<boolean>`exists (${db
        .select({ one: sql`1` })
        .from(inventoryReceiptCorrections)
        .where(
          eq(
            inventoryReceiptCorrections.inventoryReceiptItemId,
            inventoryReceiptItems.id,
          ),
        )})`.as('is_corrected'),
    })
    .from(inventoryReceiptItems)
    .innerJoin(
      inventoryReceipts,
      and(
        eq(inventoryReceipts.id, inventoryReceiptItems.receiptId),
        eq(inventoryReceipts.status, InventoryDocumentStatus.POSTED),
      ),
    )
    .innerJoin(
      purchaseOrderItems,
      eq(purchaseOrderItems.id, inventoryReceiptItems.purchaseOrderItemId),
    )
    .innerJoin(
      purchaseOrders,
      eq(purchaseOrders.id, purchaseOrderItems.purchaseOrderId),
    )
    .innerJoin(
      purchaseRequestItems,
      eq(purchaseRequestItems.id, purchaseOrderItems.purchaseRequestItemId),
    )
    .innerJoin(items, eq(items.id, purchaseRequestItems.itemId))
    .innerJoin(units, eq(units.id, items.unitId))
    .leftJoin(returned, eq(returned.receiptItemId, inventoryReceiptItems.id))
    .leftJoin(billed, eq(billed.receiptItemId, inventoryReceiptItems.id))
    .as('receipt_line_billing');
}

export async function getReceiptLineBillings(
  db: Database | DbTransaction,
  filter: {
    supplierId?: string;
    receiptItemIds?: string[];
    receiptIds?: string[];
  },
) {
  if (filter.receiptItemIds?.length === 0 || filter.receiptIds?.length === 0) {
    return [];
  }

  const billing = receiptLineBillingSubquery(db);
  const conditions: SQL[] = [];
  if (filter.supplierId) {
    conditions.push(eq(billing.supplierId, filter.supplierId));
  }
  if (filter.receiptIds) {
    conditions.push(inArray(billing.inventoryReceiptId, filter.receiptIds));
  }
  if (filter.receiptItemIds) {
    conditions.push(
      inArray(billing.inventoryReceiptItemId, filter.receiptItemIds),
    );
  }

  const receiptLines = await db
    .select()
    .from(billing)
    .where(and(...conditions))
    .orderBy(asc(billing.postedAt), asc(billing.receiptCode));

  return receiptLines.map((line) => ({
    ...line,
    unbilledQuantity: roundDecimal(
      line.effectiveQuantity - line.billedQuantity,
    ),
  }));
}

export type ReceiptLineBilling = Awaited<
  ReturnType<typeof getReceiptLineBillings>
>[number];

/** Tiền của một phần SL trên dòng phiếu. */
export function priceQuantity(
  line: { unitPrice: number; vatPercent: number; currency: Currency },
  quantity: number,
) {
  const decimals = moneyDecimals(line.currency);
  const subtotal = roundDecimal(quantity * line.unitPrice, decimals);
  const vatAmount = roundDecimal((subtotal * line.vatPercent) / 100, decimals);

  return {
    subtotal,
    vatAmount,
    amount: roundDecimal(subtotal + vatAmount, decimals),
  };
}

/** Phần lấy hết số còn lại nhận chênh lệch làm tròn: tiền cả dòng trừ các đợt đã đề nghị. SL âm là
 * khoản phải trừ. */
export function priceReceiptPortion(
  line: ReceiptLineBilling,
  quantity: number,
) {
  if (quantity !== line.unbilledQuantity) {
    return priceQuantity(line, quantity);
  }

  const decimals = moneyDecimals(line.currency);
  const whole = priceQuantity(line, line.effectiveQuantity);
  const subtotal = roundDecimal(whole.subtotal - line.billedSubtotal, decimals);
  const vatAmount = roundDecimal(
    whole.vatAmount - line.billedVatAmount,
    decimals,
  );

  return {
    subtotal,
    vatAmount,
    amount: roundDecimal(subtotal + vatAmount, decimals),
  };
}

/** Trạng thái thanh toán của phiếu nhập; phiếu không có dòng mua phải trả tiền thì không có mặt. */
export function receiptBillingStatusSubquery(db: Database | DbTransaction) {
  const billing = receiptLineBillingSubquery(db);
  const hasUnbilled = sql`bool_or(${billing.effectiveQuantity} > ${billing.billedQuantity})`;
  const hasBilled = sql`bool_or(${billing.billedQuantity} > 0)`;
  const isAllPaid = sql`coalesce(bool_and(${billing.isAllPaid}) filter (where ${billing.billedQuantity} > 0), false)`;

  return db
    .select({
      receiptId: billing.inventoryReceiptId,
      billingStatus: sql<ReceiptBillingStatus | null>`case
        when ${hasUnbilled} and ${hasBilled} then ${ReceiptBillingStatus.PARTIALLY_BILLED}
        when ${hasUnbilled} then ${ReceiptBillingStatus.UNBILLED}
        when ${hasBilled} and ${isAllPaid} then ${ReceiptBillingStatus.PAID}
        when ${hasBilled} then ${ReceiptBillingStatus.BILLED}
      end`.as('billing_status'),
    })
    .from(billing)
    .groupBy(billing.inventoryReceiptId)
    .as('receipt_billing_status');
}

export async function getReceiptBillingStatuses(
  db: Database | DbTransaction,
  receiptIds: string[],
) {
  if (!receiptIds.length) {
    return new Map<string, ReceiptBillingStatus | null>();
  }

  const statuses = receiptBillingStatusSubquery(db);
  const receiptStatuses = await db
    .select()
    .from(statuses)
    .where(inArray(statuses.receiptId, receiptIds));

  return new Map(
    receiptStatuses.map((receipt) => [
      receipt.receiptId,
      receipt.billingStatus,
    ]),
  );
}
