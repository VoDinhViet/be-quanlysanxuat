import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';

import { roundDecimal } from '../../common/utils/decimal.js';
import { vnToday } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  inventoryReceiptCorrections,
  inventoryReceiptItems,
  inventoryReceipts,
  InventoryReceiptType,
  InventoryReferenceType,
  InventoryTransactionType,
  paymentRequestItems,
  paymentRequests,
  PaymentRequestStatus,
  purchaseOrderItems,
  purchaseOrders,
  PurchaseOrderStatus,
  ReceiptStockKind,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { InventoryPostingService } from '../inventory/inventory-posting.service.js';
import { PaymentRequestItemsService } from '../payment-requests/payment-request-items.service.js';
import { getReceivedQuantityByPurchaseOrderItemId } from '../purchase-orders/purchase-order-received-quantity.query.js';
import { getBilledQuotationQuantityByPurchaseOrderItemId } from '../purchase-orders/purchase-orders.query.js';
import { getCorrectionRangeByReceiptItemId } from './inventory-receipt-corrections.query.js';
import type { CorrectReceiptItemReq } from './schemas/correct-receipt-item.req.schema.js';

@Injectable()
export class InventoryReceiptCorrectionsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly inventoryPostingService: InventoryPostingService,
    private readonly paymentRequestItemsService: PaymentRequestItemsService,
  ) {}

  async correctReceiptItem(
    receiptId: string,
    receiptItemId: string,
    body: CorrectReceiptItemReq,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const { purchaseOrderId } = await this.findCorrectableLine(
        tx,
        receiptId,
        receiptItemId,
      );
      await this.paymentRequestItemsService.lockOrder(tx, purchaseOrderId);
      const line = await this.findCorrectableLine(tx, receiptId, receiptItemId);
      await this.ensurePaymentNotLocked(tx, receiptItemId);

      if (line.quotationUnit && body.quotationQuantity === undefined) {
        throw new AppException(ErrorCode.E315, HttpStatus.UNPROCESSABLE_ENTITY);
      }

      const quantity = roundDecimal(body.quantity);
      const quantityDelta = roundDecimal(quantity - line.quantity);
      const quotationQuantity = line.quotationUnit
        ? roundDecimal(body.quotationQuantity!)
        : null;
      const quotationQuantityDelta =
        quotationQuantity === null
          ? null
          : roundDecimal(quotationQuantity - (line.quotationQuantity ?? 0));
      await this.ensureQuantityInRange(
        tx,
        {
          ...line,
          receiptItemId,
          orderedQuantity: line.originalQuantity ?? line.orderedQuantity,
        },
        quantity,
      );

      await tx.insert(inventoryReceiptCorrections).values({
        inventoryReceiptItemId: receiptItemId,
        quantityDelta,
        quotationQuantityDelta,
        reason: body.reason,
        createdBy: userId,
      });
      await tx
        .update(inventoryReceiptItems)
        .set({ quantity, quotationQuantity })
        .where(eq(inventoryReceiptItems.id, receiptItemId));

      if (line.closedAt) {
        await this.syncClosedOrderLine(
          tx,
          line.purchaseOrderItemId,
          body.reason,
        );
      }

      if (quantityDelta !== 0) {
        await this.inventoryPostingService.postDocument(tx, {
          referenceType: InventoryReferenceType.INVENTORY_RECEIPT,
          referenceId: receiptId,
          transactionDate: vnToday(),
          createdBy: userId,
          lines: [
            {
              itemId: line.itemId,
              qualityStatus: line.qualityStatus,
              signedQuantity: quantityDelta,
              type:
                quantityDelta > 0
                  ? InventoryTransactionType.ADJUSTMENT_IN
                  : InventoryTransactionType.ADJUSTMENT_OUT,
            },
          ],
        });
      }

      await this.paymentRequestItemsService.absorbReceiptLineDecrease(
        tx,
        receiptItemId,
        userId,
        'Giảm SL do kho điều chỉnh SL nhập',
      );
    });
  }

  private async findCorrectableLine(
    tx: DbTransaction,
    receiptId: string,
    receiptItemId: string,
  ) {
    const [line] = await tx
      .select({
        itemId: inventoryReceiptItems.itemId,
        quantity: inventoryReceiptItems.quantity,
        quotationQuantity: inventoryReceiptItems.quotationQuantity,
        qualityStatus: inventoryReceiptItems.qualityStatus,
        purchaseOrderItemId: purchaseOrderItems.id,
        orderedQuantity: purchaseOrderItems.quantity,
        originalQuantity: purchaseOrderItems.originalQuantity,
        quotationUnit: purchaseOrderItems.quotationUnit,
        purchaseOrderId: purchaseOrders.id,
        purchaseOrderStatus: purchaseOrders.status,
        closedAt: purchaseOrders.closedAt,
        receiptStatus: inventoryReceipts.status,
        receiptType: inventoryReceipts.receiptType,
      })
      .from(inventoryReceiptItems)
      .innerJoin(
        inventoryReceipts,
        eq(inventoryReceipts.id, inventoryReceiptItems.receiptId),
      )
      .leftJoin(
        purchaseOrderItems,
        eq(purchaseOrderItems.id, inventoryReceiptItems.purchaseOrderItemId),
      )
      .leftJoin(
        purchaseOrders,
        eq(purchaseOrders.id, purchaseOrderItems.purchaseOrderId),
      )
      .where(
        and(
          eq(inventoryReceiptItems.id, receiptItemId),
          eq(inventoryReceiptItems.receiptId, receiptId),
          eq(inventoryReceipts.stockKind, ReceiptStockKind.MATERIAL),
        ),
      );

    if (!line) {
      throw new AppException(ErrorCode.E100, HttpStatus.NOT_FOUND);
    }
    const { purchaseOrderId, purchaseOrderItemId, orderedQuantity } = line;
    if (
      line.receiptStatus !== InventoryDocumentStatus.POSTED ||
      line.receiptType !== InventoryReceiptType.PURCHASE ||
      line.purchaseOrderStatus !== PurchaseOrderStatus.ORDERED ||
      !purchaseOrderId ||
      !purchaseOrderItemId ||
      orderedQuantity === null
    ) {
      throw new AppException(ErrorCode.E389, HttpStatus.CONFLICT);
    }

    return { ...line, purchaseOrderId, purchaseOrderItemId, orderedQuantity };
  }

  private async ensurePaymentNotLocked(
    tx: DbTransaction,
    receiptItemId: string,
  ): Promise<void> {
    const requests = await tx
      .select({ status: paymentRequests.status })
      .from(paymentRequests)
      .where(
        inArray(
          paymentRequests.id,
          tx
            .select({ id: paymentRequestItems.paymentRequestId })
            .from(paymentRequestItems)
            .where(
              eq(paymentRequestItems.inventoryReceiptItemId, receiptItemId),
            ),
        ),
      )
      .orderBy(asc(paymentRequests.id))
      .for('update');

    const isLocked = requests.some(
      (request) =>
        request.status === PaymentRequestStatus.PENDING ||
        request.status === PaymentRequestStatus.PAID,
    );
    if (isLocked) {
      throw new AppException(ErrorCode.E391, HttpStatus.CONFLICT);
    }
  }

  private async syncClosedOrderLine(
    tx: DbTransaction,
    purchaseOrderItemId: string,
    reason: string,
  ): Promise<void> {
    const [receivedByPoItemId, billedQuotationByPoItemId] = await Promise.all([
      getReceivedQuantityByPurchaseOrderItemId(tx, {
        purchaseOrderItemIds: [purchaseOrderItemId],
        statuses: [InventoryDocumentStatus.POSTED],
      }),
      getBilledQuotationQuantityByPurchaseOrderItemId(tx, [
        purchaseOrderItemId,
      ]),
    ]);
    const received = receivedByPoItemId.get(purchaseOrderItemId) ?? 0;
    if (received <= 0) return;

    const billedQuotationQuantity =
      billedQuotationByPoItemId.get(purchaseOrderItemId);
    const note = `Đóng sớm, điều chỉnh SL nhập: nhận ${received}. ${reason}`;

    await tx
      .update(purchaseOrderItems)
      .set({
        originalQuantity: sql`coalesce(${purchaseOrderItems.originalQuantity}, ${purchaseOrderItems.quantity})`,
        quantity: received,
        ...(billedQuotationQuantity
          ? { quotationQuantity: billedQuotationQuantity }
          : {}),
        quantityAdjustmentReason: note.slice(0, 500),
      })
      .where(eq(purchaseOrderItems.id, purchaseOrderItemId));
  }

  private async ensureQuantityInRange(
    tx: DbTransaction,
    line: {
      receiptItemId: string;
      quantity: number;
      purchaseOrderItemId: string;
      orderedQuantity: number;
    },
    quantity: number,
  ): Promise<void> {
    const rangeByReceiptItemId = await getCorrectionRangeByReceiptItemId(tx, [
      line,
    ]);
    const { min, max } = rangeByReceiptItemId.get(line.receiptItemId)!;
    if (quantity < min || quantity > max) {
      throw new AppException(ErrorCode.E390, HttpStatus.BAD_REQUEST);
    }
  }
}
