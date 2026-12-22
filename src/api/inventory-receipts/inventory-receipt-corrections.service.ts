import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, lt } from 'drizzle-orm';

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
import {
  getBilledQuotationQuantityByPurchaseOrderItemId,
  getReceivedQuantityByPurchaseOrderItemId,
} from '../purchase-orders/purchase-orders.query.js';
import { getCorrectionRangeByReceiptItemId } from './inventory-receipt-corrections.query.js';
import type { CorrectReceiptItemReq } from './schemas/correct-receipt-item.req.schema.js';

/** Kho sửa SL gõ sai trên dòng phiếu nhập mua đã ghi sổ: dòng mang SL đúng, sổ kho ghi phần chênh,
 * lịch sử nằm ở `inventory_receipt_corrections`. */
@Injectable()
export class InventoryReceiptCorrectionsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly inventoryPostingService: InventoryPostingService,
    private readonly paymentRequestItemsService: PaymentRequestItemsService,
  ) {}

  /**
   * Rules:
   * - Chỉ phiếu mua `POSTED`, dòng gắn PO còn `ORDERED` (`E389`).
   * - SL đúng không nhỏ hơn SL trả NCC (kể cả phiếu trả còn nháp), và cộng các phiếu khác không vượt SL đặt (`E390`).
   * - Dòng đang trong YCTT chờ duyệt thì chặn (`E391`); phần giảm trừ vào các YCTT, phần tăng tự
   *   thành SL chưa đề nghị.
   */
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
      // Khoá PO trước rồi mới đọc lại dòng: cùng thứ tự khoá với các lệnh ghi YCTT.
      await this.paymentRequestItemsService.lockOrder(tx, purchaseOrderId);
      const line = await this.findCorrectableLine(tx, receiptId, receiptItemId);
      await this.ensureNoPendingRequest(tx, receiptItemId);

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

      if (quantityDelta > 0 && line.originalQuantity !== null) {
        await this.raiseClosedOrderLine(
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

  private async ensureNoPendingRequest(
    tx: DbTransaction,
    receiptItemId: string,
  ): Promise<void> {
    const [pendingLine] = await tx
      .select({ id: paymentRequestItems.id })
      .from(paymentRequestItems)
      .innerJoin(
        paymentRequests,
        eq(paymentRequests.id, paymentRequestItems.paymentRequestId),
      )
      .where(
        and(
          eq(paymentRequestItems.inventoryReceiptItemId, receiptItemId),
          eq(paymentRequests.status, PaymentRequestStatus.PENDING),
        ),
      )
      .limit(1);
    if (pendingLine) {
      throw new AppException(ErrorCode.E391, HttpStatus.CONFLICT);
    }
  }

  /** Đóng sớm đã hạ SL đặt theo số gõ sai: SL nhận vượt số đó thì nâng dòng PO lên bằng SL nhận,
   * đơn vẫn đóng. */
  private async raiseClosedOrderLine(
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
    const billedQuotationQuantity =
      billedQuotationByPoItemId.get(purchaseOrderItemId);
    const note = `Đóng sớm, điều chỉnh SL nhập: nhận ${received}. ${reason}`;

    await tx
      .update(purchaseOrderItems)
      .set({
        quantity: received,
        ...(billedQuotationQuantity
          ? { quotationQuantity: billedQuotationQuantity }
          : {}),
        quantityAdjustmentReason: note.slice(0, 500),
      })
      .where(
        and(
          eq(purchaseOrderItems.id, purchaseOrderItemId),
          lt(purchaseOrderItems.quantity, received),
        ),
      );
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
