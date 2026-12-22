import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { addDays } from 'date-fns';
import { gt, or, and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';

import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { moneyDecimals, roundDecimal } from '../../common/utils/decimal.js';
import { vnDateOf, vnToday } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  Currency,
  inventoryReceiptItems,
  inventoryReceipts,
  PaymentRequestItemType,
  paymentRequestItems,
  PaymentRequestLogAction,
  paymentRequestLogs,
  paymentRequests,
  PaymentRequestStatus,
  PaymentTerm,
  purchaseOrderItems,
  purchaseOrders,
  suppliers,
} from '../../database/schemas/index.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import {
  getOffset,
  type PageOptions,
} from '../../common/schemas/page-options.schema.js';
import { containsPattern, unaccentILike } from '../../common/utils/search.js';
import { AppException } from '../../exceptions/app.exception.js';
import {
  getReceiptLineBillings,
  priceQuantity,
  priceReceiptPortion,
  receiptLineBillingSubquery,
  type ReceiptLineBilling,
} from './payment-requests.billing.query.js';
import type { AddPaymentRequestItemsReq } from './schemas/add-payment-request-items.req.schema.js';
import {
  billableItemsResSchema,
  type BillableItemsRes,
} from './schemas/billable-items.res.schema.js';
import {
  billableReceiptResSchema,
  type BillableReceiptRes,
} from './schemas/billable-receipt.res.schema.js';
import type { CreatePaymentRequestReq } from './schemas/create-payment-request.req.schema.js';
import type { PaymentRequestItemReq } from './schemas/payment-request-item.req.schema.js';
import type { UpdatePaymentRequestItemReq } from './schemas/update-payment-request-item.req.schema.js';

const PAYMENT_TERM_DAYS: Record<PaymentTerm, number> = {
  [PaymentTerm.IMMEDIATE]: 0,
  [PaymentTerm.NET_15]: 15,
  [PaymentTerm.NET_30]: 30,
  [PaymentTerm.NET_60]: 60,
  [PaymentTerm.NET_90]: 90,
};

/** Trạng thái người mua còn được sửa dòng, sửa phát sinh và (re)gửi đề nghị thanh toán (PH-134). */
export const EDITABLE_PAYMENT_REQUEST_STATUSES: PaymentRequestStatus[] = [
  PaymentRequestStatus.DRAFT,
  PaymentRequestStatus.REJECTED,
];

/** Dòng suy ra từ các dòng hàng, được tính lại mỗi lần dòng hàng đổi. */
const ORDER_ADJUSTMENT_TYPES: PaymentRequestItemType[] = [
  PaymentRequestItemType.OTHER_COST,
  PaymentRequestItemType.ADVANCE_PAYMENT,
];

interface EditablePaymentRequest {
  id: string;
  supplierId: string;
  currency: Currency;
}

/**
 * Ghi các dòng của yêu cầu thanh toán.
 *
 * Rules:
 * - Mọi lệnh ghi khoá PO trước (theo NCC hoặc theo một PO) rồi mới đọc SL còn lại, để hai lượt đồng
 *   thời không đề nghị cùng một số hàng hay cùng trừ một khoản tạm ứng.
 * - Sau mỗi thay đổi gọi `refreshTotals`: nó là chỗ duy nhất tính lại chi phí khác, tạm ứng, số đề
 *   nghị chi và hạn thanh toán.
 */
@Injectable()
export class PaymentRequestItemsService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Phiếu nhập còn hàng chưa đề nghị, cũ nhất trước; phiếu chỉ còn khoản trừ không hiện ở đây. */
  async getBillableReceipts(
    query: PageOptions,
  ): Promise<OffsetPaginatedDto<BillableReceiptRes>> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    const billing = receiptLineBillingSubquery(this.db);
    const isBillableLine = gt(
      billing.effectiveQuantity,
      billing.billedQuantity,
    );
    const matchesKeyword = keyword
      ? or(
          unaccentILike(inventoryReceipts.code, keyword),
          unaccentILike(purchaseOrders.code, keyword),
          unaccentILike(suppliers.code, keyword),
          unaccentILike(suppliers.name, keyword),
        )
      : undefined;

    const matchingReceipts = this.db
      .select({
        id: inventoryReceipts.id,
        code: inventoryReceipts.code,
        postedAt: inventoryReceipts.postedAt,
      })
      .from(billing)
      .innerJoin(
        inventoryReceipts,
        eq(inventoryReceipts.id, billing.inventoryReceiptId),
      )
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, billing.purchaseOrderId))
      .innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
      .where(and(isBillableLine, matchesKeyword))
      .groupBy(inventoryReceipts.id)
      .as('matching_receipts');

    const [pageReceipts, total] = await Promise.all([
      this.db
        .select({ id: matchingReceipts.id })
        .from(matchingReceipts)
        .orderBy(asc(matchingReceipts.postedAt), asc(matchingReceipts.code))
        .limit(query.limit)
        .offset(getOffset(query)),
      this.db.$count(matchingReceipts),
    ]);

    const receiptIds = pageReceipts.map((receipt) => receipt.id);
    const receiptLines = await getReceiptLineBillings(this.db, { receiptIds });
    const supplierIds = [
      ...new Set(receiptLines.map((line) => line.supplierId)),
    ];
    const receiptSuppliers = supplierIds.length
      ? await this.db
          .select({
            id: suppliers.id,
            code: suppliers.code,
            name: suppliers.name,
          })
          .from(suppliers)
          .where(inArray(suppliers.id, supplierIds))
      : [];

    return new OffsetPaginatedDto(
      z.array(billableReceiptResSchema).parse(
        receiptIds.map((receiptId) => {
          const billableLines = receiptLines.filter(
            (line) =>
              line.inventoryReceiptId === receiptId &&
              line.unbilledQuantity > 0,
          );
          const [firstLine] = billableLines;
          const orderCodeById = new Map(
            billableLines.map((line) => [
              line.purchaseOrderId,
              line.purchaseOrderCode,
            ]),
          );
          return {
            id: receiptId,
            code: firstLine.receiptCode,
            postedAt: firstLine.postedAt,
            supplier: receiptSuppliers.find(
              (supplier) => supplier.id === firstLine.supplierId,
            ),
            purchaseOrders: [...orderCodeById].map(([id, code]) => ({
              id,
              code,
            })),
            lineCount: billableLines.length,
            amounts: this.sumUnbilledAmounts(billableLines),
          };
        }),
      ),
      new OffsetPaginationDto(total, query),
    );
  }

  private sumUnbilledAmounts(billableLines: ReceiptLineBilling[]) {
    const amountByCurrency = new Map<Currency, number>();
    for (const line of billableLines) {
      const { amount } = priceReceiptPortion(line, line.unbilledQuantity);
      amountByCurrency.set(
        line.currency,
        (amountByCurrency.get(line.currency) ?? 0) + amount,
      );
    }
    return [...amountByCurrency].map(([currency, amount]) => ({
      currency,
      amount: roundDecimal(amount, moneyDecimals(currency)),
    }));
  }

  async getBillableItems(supplierId: string): Promise<BillableItemsRes> {
    const receiptLines = await getReceiptLineBillings(this.db, { supplierId });
    const billableLines = receiptLines.filter(
      (line) => line.unbilledQuantity !== 0,
    );
    const purchaseOrderIds = [
      ...new Set(billableLines.map((line) => line.purchaseOrderId)),
    ];

    if (!purchaseOrderIds.length) {
      return { lines: [], purchaseOrders: [] };
    }

    const [billableOrders, claimedAmounts] = await Promise.all([
      this.db
        .select({
          id: purchaseOrders.id,
          code: purchaseOrders.code,
          otherCost: purchaseOrders.otherCost,
          advancePaymentAmount: purchaseOrders.advancePaymentAmount,
        })
        .from(purchaseOrders)
        .where(inArray(purchaseOrders.id, purchaseOrderIds))
        .orderBy(asc(purchaseOrders.code)),
      this.getClaimedAmounts(this.db, purchaseOrderIds),
    ]);

    return billableItemsResSchema.parse({
      lines: billableLines.map((line) => ({
        ...line,
        unit: line.quotationUnit ?? line.unit,
        ...priceReceiptPortion(line, line.unbilledQuantity),
      })),
      purchaseOrders: billableOrders.map((order) => {
        const claimed = claimedAmounts.get(order.id);
        return {
          ...order,
          otherCost: claimed?.hasOtherCost ? 0 : order.otherCost,
          advancePaymentAmount: Math.max(
            roundDecimal(
              order.advancePaymentAmount - (claimed?.advanceAmount ?? 0),
            ),
            0,
          ),
        };
      }),
    });
  }

  async createPaymentRequest(
    body: CreatePaymentRequestReq,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.lockSupplierOrders(tx, body.supplierId);

      const [firstLine] = await getReceiptLineBillings(tx, {
        receiptItemIds: [body.items[0].inventoryReceiptItemId],
      });
      if (!firstLine) {
        throw new AppException(ErrorCode.E386, HttpStatus.CONFLICT);
      }

      const code = await generateDocumentCode(tx, DocumentType.PAYMENT_REQUEST);
      const [paymentRequest] = await tx
        .insert(paymentRequests)
        .values({
          code,
          supplierId: body.supplierId,
          currency: firstLine.currency,
          requestedAmount: 0,
          dueDate: vnToday(),
          createdBy: userId,
        })
        .returning({ id: paymentRequests.id });

      const editable = {
        id: paymentRequest.id,
        supplierId: body.supplierId,
        currency: firstLine.currency,
      };
      await this.insertReceiptLines(tx, editable, body.items);
      await this.insertSupplierReturnCredits(tx, editable);
      await this.refreshTotals(tx, paymentRequest.id);

      await tx.insert(paymentRequestLogs).values({
        paymentRequestId: paymentRequest.id,
        action: PaymentRequestLogAction.CREATED,
        content: 'Tạo yêu cầu thanh toán',
        performedBy: userId,
      });
    });
  }

  async addItems(
    paymentRequestId: string,
    body: AddPaymentRequestItemsReq,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const paymentRequest = await this.lockEditableRequest(
        tx,
        paymentRequestId,
      );
      await this.insertReceiptLines(tx, paymentRequest, body.items);
      await this.insertSupplierReturnCredits(tx, paymentRequest);
      await this.refreshTotals(tx, paymentRequestId);
      await this.logItemsChanged(
        tx,
        paymentRequestId,
        `Thêm ${body.items.length} dòng`,
        userId,
      );
    });
  }

  async updateItem(
    paymentRequestId: string,
    paymentRequestItemId: string,
    body: UpdatePaymentRequestItemReq,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const paymentRequest = await this.lockEditableRequest(
        tx,
        paymentRequestId,
      );
      // Xoá rồi ghi lại cùng `id` để SL còn lại đã gồm phần dòng này đang giữ.
      const { inventoryReceiptItemId, purchaseOrderId } =
        await this.deleteReceiptLine(
          tx,
          paymentRequestId,
          paymentRequestItemId,
        );
      await this.insertReceiptLines(
        tx,
        paymentRequest,
        [{ inventoryReceiptItemId, billedQuantity: body.billedQuantity }],
        paymentRequestItemId,
      );
      await this.refreshTotals(tx, paymentRequestId);
      await this.refreshOtherRequests(tx, [purchaseOrderId], paymentRequestId);
      await this.logItemsChanged(
        tx,
        paymentRequestId,
        'Sửa SL đề nghị của một dòng',
        userId,
      );
    });
  }

  async removeItem(
    paymentRequestId: string,
    paymentRequestItemId: string,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.lockEditableRequest(tx, paymentRequestId);
      const { purchaseOrderId } = await this.deleteReceiptLine(
        tx,
        paymentRequestId,
        paymentRequestItemId,
      );
      await this.refreshTotals(tx, paymentRequestId);
      await this.refreshOtherRequests(tx, [purchaseOrderId], paymentRequestId);
      await this.logItemsChanged(tx, paymentRequestId, 'Bỏ một dòng', userId);
    });
  }

  /**
   * Trừ phần SL dòng phiếu vừa giảm (trả NCC đã `POSTED`, hoặc kho điều chỉnh SL nhập) khỏi phần đã
   * đề nghị — gọi trong transaction, sau khi dữ liệu dòng đã ghi. Phần chưa đề nghị tự hết trước;
   * còn lại giảm dòng ở YCTT nháp / bị từ chối; dòng đang chờ duyệt thì chặn (`E387`); phần đã chi
   * thành khoản trừ ở YCTT kế tiếp.
   */
  async absorbReceiptLineDecrease(
    tx: DbTransaction,
    inventoryReceiptItemId: string,
    userId: string,
    logReason: string,
  ): Promise<void> {
    const [receiptItem] = await tx
      .select({ purchaseOrderId: purchaseOrderItems.purchaseOrderId })
      .from(inventoryReceiptItems)
      .innerJoin(
        purchaseOrderItems,
        eq(purchaseOrderItems.id, inventoryReceiptItems.purchaseOrderItemId),
      )
      .where(eq(inventoryReceiptItems.id, inventoryReceiptItemId));
    if (!receiptItem) {
      return;
    }
    await this.lockOrder(tx, receiptItem.purchaseOrderId);

    const [receiptLine] = await getReceiptLineBillings(tx, {
      receiptItemIds: [inventoryReceiptItemId],
    });
    if (!receiptLine || receiptLine.unbilledQuantity >= 0) {
      return;
    }

    const requestLines = await tx
      .select({
        id: paymentRequestItems.id,
        paymentRequestId: paymentRequestItems.paymentRequestId,
        billedQuantity: paymentRequestItems.billedQuantity,
        status: paymentRequests.status,
      })
      .from(paymentRequestItems)
      .innerJoin(
        paymentRequests,
        eq(paymentRequests.id, paymentRequestItems.paymentRequestId),
      )
      .where(
        and(
          eq(
            paymentRequestItems.inventoryReceiptItemId,
            inventoryReceiptItemId,
          ),
          eq(paymentRequestItems.itemType, PaymentRequestItemType.RECEIPT),
          inArray(paymentRequests.status, [
            ...EDITABLE_PAYMENT_REQUEST_STATUSES,
            PaymentRequestStatus.PENDING,
          ]),
        ),
      )
      .orderBy(desc(paymentRequestItems.createdAt))
      .for('update');

    let deficit = -receiptLine.unbilledQuantity;
    const changedRequestIds = new Set<string>();
    for (const requestLine of requestLines) {
      if (deficit <= 0) break;
      if (requestLine.status === PaymentRequestStatus.PENDING) continue;

      const billedQuantity = requestLine.billedQuantity ?? 0;
      const takenQuantity = Math.min(billedQuantity, deficit);
      const nextQuantity = roundDecimal(billedQuantity - takenQuantity);
      deficit = roundDecimal(deficit - takenQuantity);
      changedRequestIds.add(requestLine.paymentRequestId);

      if (nextQuantity === 0) {
        await tx
          .delete(paymentRequestItems)
          .where(eq(paymentRequestItems.id, requestLine.id));
        continue;
      }
      await tx
        .update(paymentRequestItems)
        .set({
          billedQuantity: nextQuantity,
          ...priceQuantity(receiptLine, nextQuantity),
        })
        .where(eq(paymentRequestItems.id, requestLine.id));
    }

    const hasPendingLine = requestLines.some(
      (requestLine) => requestLine.status === PaymentRequestStatus.PENDING,
    );
    if (deficit > 0 && hasPendingLine) {
      throw new AppException(ErrorCode.E387, HttpStatus.CONFLICT);
    }

    for (const paymentRequestId of changedRequestIds) {
      const isCancelled = await this.cancelIfEmptied(
        tx,
        paymentRequestId,
        userId,
      );
      if (!isCancelled) {
        await this.refreshTotals(tx, paymentRequestId);
      }
      await this.refreshOtherRequests(
        tx,
        [receiptItem.purchaseOrderId],
        paymentRequestId,
      );
      if (isCancelled) continue;

      await this.logItemsChanged(
        tx,
        paymentRequestId,
        `${logReason} (phiếu ${receiptLine.receiptCode})`,
        userId,
      );
    }
  }

  /** YCTT không còn dòng hàng nhập nào sau khi SL dòng phiếu giảm thì huỷ luôn, không để lại phiếu rỗng; khoản
   * trừ trong phiếu (nếu có) quay về YCTT kế tiếp. */
  private async cancelIfEmptied(
    tx: DbTransaction,
    paymentRequestId: string,
    userId: string,
  ): Promise<boolean> {
    const [goodsLine] = await tx
      .select({ id: paymentRequestItems.id })
      .from(paymentRequestItems)
      .where(
        and(
          eq(paymentRequestItems.paymentRequestId, paymentRequestId),
          eq(paymentRequestItems.itemType, PaymentRequestItemType.RECEIPT),
        ),
      )
      .limit(1);
    if (goodsLine) {
      return false;
    }

    const reason =
      'Không còn hàng để đề nghị (đã trả NCC hoặc kho điều chỉnh SL nhập)';
    await tx
      .update(paymentRequests)
      .set({
        status: PaymentRequestStatus.CANCELLED,
        cancelledBy: userId,
        cancelledAt: new Date(),
        cancellationReason: reason,
      })
      .where(eq(paymentRequests.id, paymentRequestId));
    await tx.insert(paymentRequestLogs).values({
      paymentRequestId,
      action: PaymentRequestLogAction.CANCELLED,
      content: reason,
      performedBy: userId,
    });
    return true;
  }

  /** Đưa tiền tạm ứng mới của PO vào các YCTT còn sửa được — gọi sau khi PO đã ghi số mới. Đã chi
   * khoản tạm ứng thì chặn (`E284`), YCTT của PO đang chờ duyệt thì chặn (`E317`). */
  async refreshOrderAdvance(
    tx: DbTransaction,
    purchaseOrderId: string,
    userId: string,
  ): Promise<void> {
    const orderLines = await tx
      .select({
        paymentRequestId: paymentRequestItems.paymentRequestId,
        itemType: paymentRequestItems.itemType,
        status: paymentRequests.status,
      })
      .from(paymentRequestItems)
      .innerJoin(
        paymentRequests,
        eq(paymentRequests.id, paymentRequestItems.paymentRequestId),
      )
      .where(
        and(
          eq(paymentRequestItems.purchaseOrderId, purchaseOrderId),
          ne(paymentRequests.status, PaymentRequestStatus.CANCELLED),
        ),
      )
      .for('update', { of: paymentRequests });

    const hasPaidAdvance = orderLines.some(
      (line) =>
        line.status === PaymentRequestStatus.PAID &&
        line.itemType === PaymentRequestItemType.ADVANCE_PAYMENT,
    );
    if (hasPaidAdvance) {
      throw new AppException(ErrorCode.E284, HttpStatus.CONFLICT);
    }
    if (
      orderLines.some((line) => line.status === PaymentRequestStatus.PENDING)
    ) {
      throw new AppException(ErrorCode.E317, HttpStatus.CONFLICT);
    }

    const editableRequestIds = new Set(
      orderLines
        .filter((line) =>
          EDITABLE_PAYMENT_REQUEST_STATUSES.includes(line.status),
        )
        .map((line) => line.paymentRequestId),
    );
    for (const paymentRequestId of editableRequestIds) {
      await this.refreshTotals(tx, paymentRequestId);
      await tx.insert(paymentRequestLogs).values({
        paymentRequestId,
        action: PaymentRequestLogAction.ADVANCE_PAYMENT_UPDATED,
        content: 'Cập nhật tiền tạm ứng của đơn đặt hàng',
        performedBy: userId,
      });
    }
  }

  /** Khoá các PO của một YCTT trước khi huỷ nó: cùng thứ tự khoá (PO rồi YCTT) với các lệnh sửa dòng. */
  async lockRequestOrders(
    tx: DbTransaction,
    paymentRequestId: string,
  ): Promise<string[]> {
    const orders = await tx
      .select({ id: purchaseOrders.id })
      .from(purchaseOrders)
      .where(
        inArray(
          purchaseOrders.id,
          tx
            .select({ id: paymentRequestItems.purchaseOrderId })
            .from(paymentRequestItems)
            .where(eq(paymentRequestItems.paymentRequestId, paymentRequestId)),
        ),
      )
      .orderBy(asc(purchaseOrders.id))
      .for('update');

    return orders.map((order) => order.id);
  }

  /** Phần tạm ứng và chi phí khác một YCTT vừa nhả ra phải chuyển sang YCTT còn sửa được cùng PO;
   * nếu không, YCTT đó chi thừa tiền. Khoá YCTT trước khi tính để nó không kịp được gửi duyệt giữa chừng. */
  async refreshOtherRequests(
    tx: DbTransaction,
    purchaseOrderIds: string[],
    changedRequestId: string,
  ): Promise<void> {
    if (!purchaseOrderIds.length) {
      return;
    }

    const otherRequests = await tx
      .select({ id: paymentRequests.id })
      .from(paymentRequests)
      .where(
        and(
          ne(paymentRequests.id, changedRequestId),
          inArray(paymentRequests.status, EDITABLE_PAYMENT_REQUEST_STATUSES),
          inArray(
            paymentRequests.id,
            tx
              .select({ id: paymentRequestItems.paymentRequestId })
              .from(paymentRequestItems)
              .where(
                inArray(paymentRequestItems.purchaseOrderId, purchaseOrderIds),
              ),
          ),
        ),
      )
      .orderBy(asc(paymentRequests.id))
      .for('update');

    for (const otherRequest of otherRequests) {
      await this.refreshTotals(tx, otherRequest.id);
    }
  }

  /**
   * Tính lại phần suy ra của một YCTT từ các dòng hàng.
   *
   * Rules:
   * - Chi phí khác của PO vào YCTT đầu tiên có hàng của PO đó.
   * - Tạm ứng trừ dần, tối đa bằng giá trị hàng của PO trong YCTT.
   * - Hạn thanh toán = ngày ghi sổ phiếu + kỳ hạn PO, lấy hạn sớm nhất; tỷ giá theo phiếu sớm nhất.
   * - Số đề nghị chi âm thì chặn (`E328`).
   */
  async refreshTotals(
    tx: DbTransaction,
    paymentRequestId: string,
  ): Promise<void> {
    const [paymentRequest] = await tx
      .select({
        currency: paymentRequests.currency,
        extraCost: paymentRequests.extraCost,
      })
      .from(paymentRequests)
      .where(eq(paymentRequests.id, paymentRequestId));
    const decimals = moneyDecimals(paymentRequest.currency);

    await tx
      .delete(paymentRequestItems)
      .where(
        and(
          eq(paymentRequestItems.paymentRequestId, paymentRequestId),
          inArray(paymentRequestItems.itemType, ORDER_ADJUSTMENT_TYPES),
        ),
      );

    const goodsLines = await tx
      .select({
        itemType: paymentRequestItems.itemType,
        amount: paymentRequestItems.amount,
        purchaseOrderId: purchaseOrders.id,
        otherCost: purchaseOrders.otherCost,
        advancePaymentAmount: purchaseOrders.advancePaymentAmount,
        paymentTerm: purchaseOrders.paymentTerm,
        exchangeRate: purchaseOrders.exchangeRate,
        postedAt: inventoryReceipts.postedAt,
      })
      .from(paymentRequestItems)
      .innerJoin(
        purchaseOrders,
        eq(purchaseOrders.id, paymentRequestItems.purchaseOrderId),
      )
      .leftJoin(
        inventoryReceipts,
        eq(inventoryReceipts.id, paymentRequestItems.inventoryReceiptId),
      )
      .where(eq(paymentRequestItems.paymentRequestId, paymentRequestId))
      .orderBy(asc(inventoryReceipts.postedAt));

    const receiptLines = goodsLines.filter(
      (line) => line.itemType === PaymentRequestItemType.RECEIPT,
    );
    const claimedAmounts = await this.getClaimedAmounts(tx, [
      ...new Set(receiptLines.map((line) => line.purchaseOrderId)),
    ]);

    const goodsAmountByOrderId = new Map<string, number>();
    for (const line of receiptLines) {
      goodsAmountByOrderId.set(
        line.purchaseOrderId,
        (goodsAmountByOrderId.get(line.purchaseOrderId) ?? 0) + line.amount,
      );
    }

    const adjustments: (typeof paymentRequestItems.$inferInsert)[] = [];
    let advanceTotal = 0;
    for (const [purchaseOrderId, goodsAmount] of goodsAmountByOrderId) {
      const order = receiptLines.find(
        (line) => line.purchaseOrderId === purchaseOrderId,
      )!;
      const claimed = claimedAmounts.get(purchaseOrderId);

      if (order.otherCost > 0 && !claimed?.hasOtherCost) {
        adjustments.push({
          paymentRequestId,
          purchaseOrderId,
          itemType: PaymentRequestItemType.OTHER_COST,
          amount: order.otherCost,
        });
      }

      const remainingAdvance =
        order.advancePaymentAmount - (claimed?.advanceAmount ?? 0);
      const deduction = roundDecimal(
        Math.min(remainingAdvance, goodsAmount),
        decimals,
      );
      if (deduction > 0) {
        advanceTotal += deduction;
        adjustments.push({
          paymentRequestId,
          purchaseOrderId,
          itemType: PaymentRequestItemType.ADVANCE_PAYMENT,
          amount: -deduction,
        });
      }
    }

    if (adjustments.length) {
      await tx.insert(paymentRequestItems).values(adjustments);
    }

    const requestedAmount = roundDecimal(
      [...goodsLines, ...adjustments].reduce(
        (sum, line) => sum + line.amount,
        paymentRequest.extraCost,
      ),
      decimals,
    );
    if (requestedAmount < 0) {
      throw new AppException(ErrorCode.E328, HttpStatus.UNPROCESSABLE_ENTITY);
    }

    const dueDates = receiptLines.map((line) =>
      addDays(
        vnDateOf(line.postedAt!),
        PAYMENT_TERM_DAYS[line.paymentTerm ?? PaymentTerm.IMMEDIATE],
      ).getTime(),
    );

    await tx
      .update(paymentRequests)
      .set({
        requestedAmount,
        advancePaymentAmount: roundDecimal(advanceTotal, decimals),
        ...(receiptLines.length
          ? {
              dueDate: new Date(Math.min(...dueDates)),
              exchangeRate: receiptLines[0].exchangeRate,
            }
          : {}),
      })
      .where(eq(paymentRequests.id, paymentRequestId));
  }

  /** Chi phí khác và tạm ứng của PO đang nằm trong YCTT chưa huỷ. */
  private async getClaimedAmounts(
    executor: Database | DbTransaction,
    purchaseOrderIds: string[],
  ) {
    if (!purchaseOrderIds.length) {
      return new Map<
        string,
        { hasOtherCost: boolean; advanceAmount: number }
      >();
    }

    const claimedOrders = await executor
      .select({
        purchaseOrderId: paymentRequestItems.purchaseOrderId,
        hasOtherCost: sql<boolean>`bool_or(${paymentRequestItems.itemType} = ${PaymentRequestItemType.OTHER_COST})`,
        advanceAmount:
          sql<number>`coalesce(-sum(${paymentRequestItems.amount}) filter (where ${paymentRequestItems.itemType} = ${PaymentRequestItemType.ADVANCE_PAYMENT}), 0)`.mapWith(
            Number,
          ),
      })
      .from(paymentRequestItems)
      .innerJoin(
        paymentRequests,
        eq(paymentRequests.id, paymentRequestItems.paymentRequestId),
      )
      .where(
        and(
          inArray(paymentRequestItems.purchaseOrderId, purchaseOrderIds),
          ne(paymentRequests.status, PaymentRequestStatus.CANCELLED),
        ),
      )
      .groupBy(paymentRequestItems.purchaseOrderId);

    return new Map(
      claimedOrders.map((order) => [order.purchaseOrderId, order]),
    );
  }

  private async insertReceiptLines(
    tx: DbTransaction,
    paymentRequest: EditablePaymentRequest,
    requestItems: PaymentRequestItemReq[],
    paymentRequestItemId?: string,
  ): Promise<void> {
    const receiptLines = await getReceiptLineBillings(tx, {
      receiptItemIds: requestItems.map((item) => item.inventoryReceiptItemId),
    });
    const receiptLineByReceiptItemId = new Map(
      receiptLines.map((line) => [line.inventoryReceiptItemId, line]),
    );

    await tx.insert(paymentRequestItems).values(
      requestItems.map((requestItem) => {
        const receiptLine = receiptLineByReceiptItemId.get(
          requestItem.inventoryReceiptItemId,
        );
        const billedQuantity = roundDecimal(requestItem.billedQuantity);
        this.ensureBillable(paymentRequest, receiptLine, billedQuantity);

        return {
          id: paymentRequestItemId,
          ...this.toGoodsLine(paymentRequest.id, receiptLine, billedQuantity),
          itemType: PaymentRequestItemType.RECEIPT,
        };
      }),
    );
  }

  private ensureBillable(
    paymentRequest: EditablePaymentRequest,
    receiptLine: ReceiptLineBilling | undefined,
    billedQuantity: number,
  ): asserts receiptLine is ReceiptLineBilling {
    if (!receiptLine) {
      throw new AppException(ErrorCode.E386, HttpStatus.CONFLICT);
    }
    if (receiptLine.supplierId !== paymentRequest.supplierId) {
      throw new AppException(ErrorCode.E384, HttpStatus.CONFLICT);
    }
    if (receiptLine.currency !== paymentRequest.currency) {
      throw new AppException(ErrorCode.E385, HttpStatus.CONFLICT);
    }
    if (billedQuantity <= 0 || billedQuantity > receiptLine.unbilledQuantity) {
      throw new AppException(ErrorCode.E386, HttpStatus.CONFLICT);
    }
  }

  /** Khoản phải trừ (trả hàng, điều chỉnh giảm) sau khi đã đề nghị của cùng NCC và loại tiền luôn được trừ vào YCTT đang lập. */
  private async insertSupplierReturnCredits(
    tx: DbTransaction,
    paymentRequest: EditablePaymentRequest,
  ): Promise<void> {
    const receiptLines = await getReceiptLineBillings(tx, {
      supplierId: paymentRequest.supplierId,
    });
    const creditLines = receiptLines.filter(
      (line) =>
        line.unbilledQuantity < 0 && line.currency === paymentRequest.currency,
    );
    if (!creditLines.length) {
      return;
    }

    await tx.insert(paymentRequestItems).values(
      creditLines.map((line) => ({
        ...this.toGoodsLine(paymentRequest.id, line, line.unbilledQuantity),
        itemType:
          line.isCorrected && !line.lastSupplierReturnId
            ? PaymentRequestItemType.RECEIPT_CORRECTION
            : PaymentRequestItemType.SUPPLIER_RETURN,
        supplierReturnId: line.lastSupplierReturnId,
      })),
    );
  }

  private toGoodsLine(
    paymentRequestId: string,
    receiptLine: ReceiptLineBilling,
    billedQuantity: number,
  ) {
    return {
      paymentRequestId,
      purchaseOrderId: receiptLine.purchaseOrderId,
      inventoryReceiptId: receiptLine.inventoryReceiptId,
      inventoryReceiptItemId: receiptLine.inventoryReceiptItemId,
      billedQuantity,
      unitPrice: receiptLine.unitPrice,
      vatPercent: receiptLine.vatPercent,
      ...priceReceiptPortion(receiptLine, billedQuantity),
    };
  }

  /** Chỉ dòng hàng nhập bỏ được; khoản trừ và khoản theo PO do hệ thống quản. */
  private async deleteReceiptLine(
    tx: DbTransaction,
    paymentRequestId: string,
    paymentRequestItemId: string,
  ): Promise<{ inventoryReceiptItemId: string; purchaseOrderId: string }> {
    const [deletedLine] = await tx
      .delete(paymentRequestItems)
      .where(
        and(
          eq(paymentRequestItems.id, paymentRequestItemId),
          eq(paymentRequestItems.paymentRequestId, paymentRequestId),
          eq(paymentRequestItems.itemType, PaymentRequestItemType.RECEIPT),
        ),
      )
      .returning({
        inventoryReceiptItemId: paymentRequestItems.inventoryReceiptItemId,
        purchaseOrderId: paymentRequestItems.purchaseOrderId,
      });

    if (!deletedLine) {
      throw new AppException(ErrorCode.E157, HttpStatus.NOT_FOUND);
    }
    return {
      inventoryReceiptItemId: deletedLine.inventoryReceiptItemId!,
      purchaseOrderId: deletedLine.purchaseOrderId,
    };
  }

  private async lockEditableRequest(
    tx: DbTransaction,
    paymentRequestId: string,
  ): Promise<EditablePaymentRequest> {
    const [requestOwner] = await tx
      .select({ supplierId: paymentRequests.supplierId })
      .from(paymentRequests)
      .where(eq(paymentRequests.id, paymentRequestId));
    const supplierId = requestOwner?.supplierId;
    if (!supplierId) {
      throw new AppException(ErrorCode.E157, HttpStatus.NOT_FOUND);
    }
    await this.lockSupplierOrders(tx, supplierId);

    const [paymentRequest] = await tx
      .select({
        status: paymentRequests.status,
        currency: paymentRequests.currency,
      })
      .from(paymentRequests)
      .where(eq(paymentRequests.id, paymentRequestId))
      .for('update');
    if (!EDITABLE_PAYMENT_REQUEST_STATUSES.includes(paymentRequest.status)) {
      throw new AppException(ErrorCode.E158, HttpStatus.CONFLICT);
    }

    return {
      id: paymentRequestId,
      supplierId,
      currency: paymentRequest.currency,
    };
  }

  private async lockSupplierOrders(
    tx: DbTransaction,
    supplierId: string,
  ): Promise<void> {
    await tx
      .select({ id: purchaseOrders.id })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.supplierId, supplierId))
      .orderBy(asc(purchaseOrders.id))
      .for('update');
  }

  async lockOrder(tx: DbTransaction, purchaseOrderId: string): Promise<void> {
    await tx
      .select({ id: purchaseOrders.id })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, purchaseOrderId))
      .for('update');
  }

  private async logItemsChanged(
    tx: DbTransaction,
    paymentRequestId: string,
    content: string,
    userId: string,
  ): Promise<void> {
    await tx.insert(paymentRequestLogs).values({
      paymentRequestId,
      action: PaymentRequestLogAction.ITEMS_CHANGED,
      content,
      performedBy: userId,
    });
  }
}
