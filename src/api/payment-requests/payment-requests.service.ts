import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  count,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  lt,
  lte,
  ne,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';

import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import { buildXlsxBuffer, XLSX_MIME } from '../../common/utils/excel.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import {
  exclusiveEndOfDay,
  getFileTimestamp,
  startOfVnDay,
} from '../../common/utils/time.js';
import {
  formatDecimal,
  moneyDecimals,
  roundDecimal,
} from '../../common/utils/decimal.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  Currency,
  InventoryDocumentStatus,
  PaymentRequestLogAction,
  paymentRequestLogs,
  PaymentRequestItemType,
  paymentRequestItems,
  PaymentRequestStatus,
  paymentRequestFiles,
  paymentRequests,
  purchaseOrders,
  type PurchaseOrderSelect,
  suppliers,
  users,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import type { UpdateDocumentFilesReq } from '../files/schemas/update-document-files.req.schema.js';
import { FilesService } from '../files/files.service.js';
import { getReceivedQuantityByPurchaseOrderItemId } from '../purchase-orders/purchase-order-received-quantity.query.js';
import {
  calculatePurchaseOrderAmounts,
  getBilledQuotationQuantityByPurchaseOrderItemId,
} from '../purchase-orders/purchase-orders.query.js';
import type { CancelPaymentRequestReq } from './schemas/cancel-payment-request.req.schema.js';
import type { ExportPaymentRequestsReq } from './schemas/export-payment-requests.req.schema.js';
import type { GetPaymentRequestLogsReq } from './schemas/get-payment-request-logs.req.schema.js';
import type { GetPaymentRequestsReq } from './schemas/get-payment-requests.req.schema.js';
import type { RejectPaymentRequestReq } from './schemas/reject-payment-request.req.schema.js';
import type { UpdatePaymentRequestExtraCostReq } from './schemas/update-payment-request-extra-cost.req.schema.js';
import type { UpdatePaymentRequestInvoiceReq } from './schemas/update-payment-request-invoice.req.schema.js';
import type { UpdatePaymentRequestNoteReq } from './schemas/update-payment-request-note.req.schema.js';
import type { UpdatePaymentRequestUrgencyReq } from './schemas/update-payment-request-urgency.req.schema.js';
import {
  EDITABLE_PAYMENT_REQUEST_STATUSES,
  PaymentRequestItemsService,
} from './payment-request-items.service.js';
import { getReceiptLineBillings } from './payment-requests.billing.query.js';
import { PAYMENT_REQUEST_EXPORT_COLUMNS } from './payment-requests.export.js';
import { z } from 'zod';
import {
  pagePaymentRequestResSchema,
  type PagePaymentRequestRes,
} from './schemas/page-payment-request.res.schema.js';
import {
  paymentRequestLogResSchema,
  type PaymentRequestLogRes,
} from './schemas/payment-request-log.res.schema.js';
import {
  paymentRequestResSchema,
  type PaymentRequestRes,
} from './schemas/payment-request.res.schema.js';

const OPEN_PAYMENT_REQUEST_STATUSES: readonly PaymentRequestStatus[] = [
  PaymentRequestStatus.DRAFT,
  PaymentRequestStatus.PENDING,
  PaymentRequestStatus.REJECTED,
];

const NON_CANCELLED_PAYMENT_REQUEST_STATUSES: readonly PaymentRequestStatus[] =
  Object.values(PaymentRequestStatus).filter(
    (status) => status !== PaymentRequestStatus.CANCELLED,
  );

const MAX_LOG_CONTENT_LENGTH = 1000;

function truncateLogContent(content: string): string {
  return content.slice(0, MAX_LOG_CONTENT_LENGTH);
}

function settledTotalOf(paymentRequest: {
  requestedAmount: number;
  advancePaymentAmount: number;
  extraCost: number;
}): number {
  return (
    paymentRequest.requestedAmount +
    paymentRequest.advancePaymentAmount -
    paymentRequest.extraCost
  );
}

function joinNotes(notes: (string | null)[]): string | null {
  return [...new Set(notes.filter(Boolean))].join(' · ') || null;
}

const STALE_REJECTION_THRESHOLD_DAYS = 3;
const DAY_IN_MS = 24 * 60 * 60 * 1000;

function staleRejectionCondition() {
  const cutoff = new Date(
    Date.now() - STALE_REJECTION_THRESHOLD_DAYS * DAY_IN_MS,
  );
  return and(
    eq(paymentRequests.status, PaymentRequestStatus.REJECTED),
    lte(paymentRequests.rejectedAt, cutoff),
  );
}

function staleRejectionDaysOf(paymentRequest: {
  status: PaymentRequestStatus;
  rejectedAt: Date | null;
}): number | null {
  if (
    paymentRequest.status !== PaymentRequestStatus.REJECTED ||
    !paymentRequest.rejectedAt
  ) {
    return null;
  }
  const days = Math.floor(
    (Date.now() - paymentRequest.rejectedAt.getTime()) / DAY_IN_MS,
  );
  if (days < STALE_REJECTION_THRESHOLD_DAYS) return null;

  return days;
}

@Injectable()
export class PaymentRequestsService {
  private static readonly MAX_EXPORT_ROWS = 10_000;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly filesService: FilesService,
    private readonly paymentRequestItemsService: PaymentRequestItemsService,
  ) {}

  async getPaymentRequests(
    query: GetPaymentRequestsReq,
  ): Promise<OffsetPaginatedDto<PagePaymentRequestRes>> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    const poCodeKeyword = query.poCode
      ? containsPattern(query.poCode)
      : undefined;

    const where = and(
      keyword
        ? or(
            unaccentILike(paymentRequests.code, keyword),
            this.hasPurchaseOrderCode(keyword),
            unaccentILike(paymentRequests.supplierInvoiceNo, keyword),
          )
        : undefined,
      poCodeKeyword ? this.hasPurchaseOrderCode(poCodeKeyword) : undefined,
      query.supplierId
        ? eq(paymentRequests.supplierId, query.supplierId)
        : undefined,
      query.status ? eq(paymentRequests.status, query.status) : undefined,
      query.isUrgent !== undefined
        ? eq(paymentRequests.isUrgent, query.isUrgent)
        : undefined,
      query.isStaleRejection ? staleRejectionCondition() : undefined,
      query.startDate
        ? gte(paymentRequests.createdAt, startOfVnDay(query.startDate))
        : undefined,
      query.endDate
        ? lt(paymentRequests.createdAt, exclusiveEndOfDay(query.endDate))
        : undefined,
    );

    const [pagePaymentRequests, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: paymentRequests.id,
          code: paymentRequests.code,
          supplier: getTableColumns(suppliers),
          currency: paymentRequests.currency,
          exchangeRate: paymentRequests.exchangeRate,
          purchaseOrderTotalAmount:
            sql<number>`${paymentRequests.requestedAmount} + ${paymentRequests.advancePaymentAmount} - ${paymentRequests.extraCost}`.mapWith(
              Number,
            ),
          advancePaymentAmount: paymentRequests.advancePaymentAmount,
          requestedAmount: paymentRequests.requestedAmount,
          extraCost: paymentRequests.extraCost,
          extraCostNote: paymentRequests.extraCostNote,
          supplierInvoiceNo: paymentRequests.supplierInvoiceNo,
          isUrgent: paymentRequests.isUrgent,
          status: paymentRequests.status,
          createdAt: paymentRequests.createdAt,
          rejectedAt: paymentRequests.rejectedAt,
        })
        .from(paymentRequests)
        .innerJoin(suppliers, eq(suppliers.id, paymentRequests.supplierId))
        .where(where)
        .limit(query.limit)
        .offset(getOffset(query))
        .orderBy(desc(paymentRequests.createdAt)),
      this.db.select({ total: count() }).from(paymentRequests).where(where),
    ]);

    const purchaseOrdersByRequestId = await this.getPurchaseOrdersByRequestId(
      pagePaymentRequests.map((paymentRequest) => paymentRequest.id),
    );

    return new OffsetPaginatedDto(
      z.array(pagePaymentRequestResSchema).parse(
        pagePaymentRequests.map((paymentRequest) => ({
          ...paymentRequest,
          purchaseOrders:
            purchaseOrdersByRequestId.get(paymentRequest.id) ?? [],
          staleRejectionDays: staleRejectionDaysOf(paymentRequest),
        })),
      ),
      new OffsetPaginationDto(total, query),
    );
  }

  async exportPaymentRequests(
    query: ExportPaymentRequestsReq,
  ): Promise<StreamableFile> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    const poCodeKeyword = query.poCode
      ? containsPattern(query.poCode)
      : undefined;

    const where = and(
      keyword
        ? or(
            unaccentILike(paymentRequests.code, keyword),
            this.hasPurchaseOrderCode(keyword),
            unaccentILike(paymentRequests.supplierInvoiceNo, keyword),
          )
        : undefined,
      poCodeKeyword ? this.hasPurchaseOrderCode(poCodeKeyword) : undefined,
      query.supplierId
        ? eq(paymentRequests.supplierId, query.supplierId)
        : undefined,
      query.status ? eq(paymentRequests.status, query.status) : undefined,
      query.isUrgent !== undefined
        ? eq(paymentRequests.isUrgent, query.isUrgent)
        : undefined,
      query.isStaleRejection ? staleRejectionCondition() : undefined,
      query.startDate
        ? gte(paymentRequests.createdAt, startOfVnDay(query.startDate))
        : undefined,
      query.endDate
        ? lt(paymentRequests.createdAt, exclusiveEndOfDay(query.endDate))
        : undefined,
    );

    const exportedPaymentRequests = await this.db
      .select({
        id: paymentRequests.id,
        code: paymentRequests.code,
        supplier: getTableColumns(suppliers),
        currency: paymentRequests.currency,
        requestedAmount: paymentRequests.requestedAmount,
        extraCost: paymentRequests.extraCost,
        extraCostNote: paymentRequests.extraCostNote,
        dueDate: paymentRequests.dueDate,
        status: paymentRequests.status,
        paidAt: paymentRequests.paidAt,
        cancellationReason: paymentRequests.cancellationReason,
        supplierInvoiceNo: paymentRequests.supplierInvoiceNo,
        isUrgent: paymentRequests.isUrgent,
        note: paymentRequests.note,
        creatorName: users.fullName,
        createdAt: paymentRequests.createdAt,
      })
      .from(paymentRequests)
      .innerJoin(suppliers, eq(suppliers.id, paymentRequests.supplierId))
      .leftJoin(users, eq(users.id, paymentRequests.createdBy))
      .where(where)
      .orderBy(desc(paymentRequests.createdAt))
      .limit(PaymentRequestsService.MAX_EXPORT_ROWS);

    const purchaseOrdersByRequestId = await this.getPurchaseOrdersByRequestId(
      exportedPaymentRequests.map((paymentRequest) => paymentRequest.id),
    );

    const buffer = await buildXlsxBuffer(
      'Yêu cầu thanh toán',
      PAYMENT_REQUEST_EXPORT_COLUMNS,
      exportedPaymentRequests.map((paymentRequest) => {
        const orders = purchaseOrdersByRequestId.get(paymentRequest.id) ?? [];
        return {
          ...paymentRequest,
          poCode: orders.map((order) => order.code).join(', '),
          note: paymentRequest.note ?? joinNotes(orders.map((o) => o.note)),
        };
      }),
    );
    const fileName = `yeu-cau-thanh-toan-${getFileTimestamp()}.xlsx`;

    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="${fileName}"`,
    });
  }

  async getPaymentRequest(
    paymentRequestId: string,
  ): Promise<PaymentRequestRes> {
    const paymentRequest = await this.db.query.paymentRequests.findFirst({
      where: { id: paymentRequestId },
      with: {
        supplier: true,
        items: { with: { purchaseOrder: { with: { assignedUser: true } } } },
        sentByUser: true,
        rejectedByUser: true,
        paidByUser: true,
        cancelledByUser: true,
        creatorBy: true,
        files: {
          with: { file: true },
          orderBy: { createdAt: 'asc', id: 'asc' },
        },
      },
    });

    if (!paymentRequest) {
      throw new AppException(ErrorCode.E157, HttpStatus.NOT_FOUND);
    }

    const receiptLines = await getReceiptLineBillings(this.db, {
      receiptItemIds: paymentRequest.items
        .map((item) => item.inventoryReceiptItemId)
        .filter((id) => id !== null),
    });
    const receiptLineByReceiptItemId = new Map(
      receiptLines.map((line) => [line.inventoryReceiptItemId, line]),
    );
    const orderById = new Map(
      paymentRequest.items.map((item) => [
        item.purchaseOrder.id,
        item.purchaseOrder,
      ]),
    );
    const orders = [...orderById.values()].sort((first, second) =>
      first.code.localeCompare(second.code),
    );
    const goodsLines = paymentRequest.items.filter(
      (item) => item.inventoryReceiptItemId !== null,
    );
    const decimals = moneyDecimals(paymentRequest.currency);
    const sumOf = (amounts: number[]) =>
      roundDecimal(
        amounts.reduce((sum, amount) => sum + amount, 0),
        decimals,
      );
    const vatPercents = [
      ...new Set(goodsLines.map((line) => line.vatPercent ?? 0)),
    ].sort((first, second) => first - second);

    const responseItems = paymentRequest.items.map((item) => {
      const receiptLine = item.inventoryReceiptItemId
        ? receiptLineByReceiptItemId.get(item.inventoryReceiptItemId)
        : undefined;
      return {
        id: item.id,
        itemType: item.itemType,
        purchaseOrderId: item.purchaseOrder.id,
        purchaseOrderCode: item.purchaseOrder.code,
        inventoryReceiptId: item.inventoryReceiptId,
        inventoryReceiptItemId: item.inventoryReceiptItemId,
        receiptCode: receiptLine?.receiptCode ?? null,
        supplyCode: receiptLine?.supplyCode ?? null,
        supplyName: receiptLine?.supplyName ?? null,
        unit: receiptLine?.unit ?? null,
        quotationUnit: receiptLine?.quotationUnit ?? null,
        orderedQty: receiptLine?.orderedQuantity ?? null,
        receivedQty: receiptLine?.receivedQuantity ?? null,
        billedQuantity: item.billedQuantity,
        unbilledQuantity: receiptLine?.unbilledQuantity ?? null,
        isCorrected: receiptLine?.isCorrected ?? false,
        unitPrice: item.unitPrice,
        lineTotal: item.subtotal,
        vatPercent: item.vatPercent,
        vatAmount: item.vatAmount,
        amountWithVat: item.amount,
      };
    });
    responseItems.sort(
      (first, second) =>
        Number(!first.receiptCode) - Number(!second.receiptCode) ||
        (first.receiptCode ?? '').localeCompare(second.receiptCode ?? '') ||
        (first.supplyCode ?? '').localeCompare(second.supplyCode ?? ''),
    );

    return paymentRequestResSchema.parse({
      ...paymentRequest,
      purchaseOrders: orders,
      purchaseOrderTotalAmount: settledTotalOf(paymentRequest),
      subtotal: sumOf(goodsLines.map((line) => line.subtotal)),
      vatAmount: sumOf(goodsLines.map((line) => line.vatAmount)),
      vatByRate: vatPercents.map((vatPercent) => ({
        vatPercent,
        vatAmount: sumOf(
          goodsLines
            .filter((line) => (line.vatPercent ?? 0) === vatPercent)
            .map((line) => line.vatAmount),
        ),
      })),
      otherCost: sumOf(
        paymentRequest.items
          .filter((item) => item.itemType === PaymentRequestItemType.OTHER_COST)
          .map((item) => item.amount),
      ),
      otherCostNote: joinNotes(orders.map((order) => order.otherCostNote)),
      advancePaymentNote: joinNotes(
        orders.map((order) => order.advancePaymentNote),
      ),
      purchaseOrderNote: joinNotes(orders.map((order) => order.note)),
      items: responseItems,
      createdBy: paymentRequest.creatorBy,
      sentBy: paymentRequest.sentByUser,
      rejectedBy: paymentRequest.rejectedByUser,
      paidBy: paymentRequest.paidByUser,
      cancelledBy: paymentRequest.cancelledByUser,
      files: paymentRequest.files.map((requestFile) => requestFile.file),
    });
  }

  async markPaymentRequestPaid(
    paymentRequestId: string,
    userId: string,
  ): Promise<void> {
    await this.ensurePaymentRequestStatus(paymentRequestId, [
      PaymentRequestStatus.PENDING,
    ]);

    await this.db.transaction(async (tx) => {
      await this.transitionStatus(
        tx,
        paymentRequestId,
        [PaymentRequestStatus.PENDING],
        {
          status: PaymentRequestStatus.PAID,
          paidBy: userId,
          paidAt: new Date(),
        },
      );

      await tx.insert(paymentRequestLogs).values({
        paymentRequestId,
        action: PaymentRequestLogAction.PAID,
        content: 'Đánh dấu đã thanh toán',
        performedBy: userId,
      });
    });
  }

  async cancelPaymentRequest(
    paymentRequestId: string,
    body: CancelPaymentRequestReq,
    userId: string,
  ): Promise<void> {
    await this.ensurePaymentRequestStatus(
      paymentRequestId,
      OPEN_PAYMENT_REQUEST_STATUSES,
    );

    await this.db.transaction(async (tx) => {
      const purchaseOrderIds =
        await this.paymentRequestItemsService.lockRequestOrders(
          tx,
          paymentRequestId,
        );
      await this.markCancelled(tx, paymentRequestId, userId, body.reason);
      await this.paymentRequestItemsService.refreshOtherRequests(
        tx,
        purchaseOrderIds,
        paymentRequestId,
      );
    });
  }

  async sendPaymentRequest(
    paymentRequestId: string,
    userId: string,
  ): Promise<void> {
    await this.ensurePaymentRequestStatus(
      paymentRequestId,
      EDITABLE_PAYMENT_REQUEST_STATUSES,
    );

    await this.db.transaction(async (tx) => {
      await this.transitionStatus(
        tx,
        paymentRequestId,
        EDITABLE_PAYMENT_REQUEST_STATUSES,
        {
          status: PaymentRequestStatus.PENDING,
          sentBy: userId,
          sentAt: new Date(),
        },
      );

      await tx.insert(paymentRequestLogs).values({
        paymentRequestId,
        action: PaymentRequestLogAction.SENT,
        content: 'Đề nghị thanh toán',
        performedBy: userId,
      });
    });
  }

  async rejectPaymentRequest(
    paymentRequestId: string,
    body: RejectPaymentRequestReq,
    userId: string,
  ): Promise<void> {
    await this.ensurePaymentRequestStatus(paymentRequestId, [
      PaymentRequestStatus.PENDING,
    ]);

    await this.db.transaction(async (tx) => {
      await this.transitionStatus(
        tx,
        paymentRequestId,
        [PaymentRequestStatus.PENDING],
        {
          status: PaymentRequestStatus.REJECTED,
          rejectedBy: userId,
          rejectedAt: new Date(),
          rejectionReason: body.reason,
        },
      );

      await tx.insert(paymentRequestLogs).values({
        paymentRequestId,
        action: PaymentRequestLogAction.REJECTED,
        content: truncateLogContent(
          `Từ chối thanh toán — lý do: ${body.reason}`,
        ),
        performedBy: userId,
      });
    });
  }

  async updatePaymentRequestExtraCost(
    paymentRequestId: string,
    body: UpdatePaymentRequestExtraCostReq,
    userId: string,
  ): Promise<void> {
    const nextExtraCost = body.extraCost ?? 0;
    const nextExtraCostNote = body.extraCostNote?.trim() || null;

    await this.db.transaction(async (tx) => {
      const [paymentRequest] = await tx
        .select({
          status: paymentRequests.status,
          currency: paymentRequests.currency,
        })
        .from(paymentRequests)
        .where(eq(paymentRequests.id, paymentRequestId))
        .for('update');

      if (!paymentRequest) {
        throw new AppException(ErrorCode.E157, HttpStatus.NOT_FOUND);
      }
      if (!EDITABLE_PAYMENT_REQUEST_STATUSES.includes(paymentRequest.status)) {
        throw new AppException(ErrorCode.E158, HttpStatus.CONFLICT);
      }

      const { currency } = paymentRequest;
      const extraCost = roundDecimal(nextExtraCost, moneyDecimals(currency));
      const [{ itemsAmount }] = await tx
        .select({
          itemsAmount:
            sql<number>`coalesce(sum(${paymentRequestItems.amount}), 0)`.mapWith(
              Number,
            ),
        })
        .from(paymentRequestItems)
        .where(eq(paymentRequestItems.paymentRequestId, paymentRequestId));
      const requestedAmount = roundDecimal(
        itemsAmount + extraCost,
        moneyDecimals(currency),
      );
      if (requestedAmount < 0) {
        throw new AppException(ErrorCode.E328, HttpStatus.UNPROCESSABLE_ENTITY);
      }

      await this.transitionStatus(
        tx,
        paymentRequestId,
        EDITABLE_PAYMENT_REQUEST_STATUSES,
        {
          extraCost,
          extraCostNote: nextExtraCostNote,
          requestedAmount,
        },
      );

      await tx.insert(paymentRequestLogs).values({
        paymentRequestId,
        action: PaymentRequestLogAction.EXTRA_COST_UPDATED,
        content: truncateLogContent(
          `Cập nhật chi phí phát sinh: ${formatDecimal(extraCost)} ${currency === Currency.VND ? 'đ' : currency}${nextExtraCostNote ? ` (${nextExtraCostNote})` : ''}`,
        ),
        performedBy: userId,
      });
    });
  }

  async updatePaymentRequestInvoice(
    paymentRequestId: string,
    body: UpdatePaymentRequestInvoiceReq,
  ): Promise<void> {
    await this.ensurePaymentRequestStatus(
      paymentRequestId,
      NON_CANCELLED_PAYMENT_REQUEST_STATUSES,
    );

    await this.db
      .update(paymentRequests)
      .set({ supplierInvoiceNo: body.supplierInvoiceNo?.trim() || null })
      .where(eq(paymentRequests.id, paymentRequestId));
  }

  async updatePaymentRequestNote(
    paymentRequestId: string,
    body: UpdatePaymentRequestNoteReq,
  ): Promise<void> {
    await this.ensurePaymentRequestStatus(
      paymentRequestId,
      NON_CANCELLED_PAYMENT_REQUEST_STATUSES,
    );

    await this.db
      .update(paymentRequests)
      .set({ note: body.note?.trim() || null })
      .where(eq(paymentRequests.id, paymentRequestId));
  }

  async updatePaymentRequestFiles(
    paymentRequestId: string,
    body: UpdateDocumentFilesReq,
  ): Promise<void> {
    const fileIds = [...new Set(body.fileIds)];
    await this.filesService.linkFiles(fileIds);

    await this.db.transaction(async (tx) => {
      const [paymentRequest] = await tx
        .select({ status: paymentRequests.status })
        .from(paymentRequests)
        .where(eq(paymentRequests.id, paymentRequestId))
        .for('update');

      if (!paymentRequest) {
        throw new AppException(ErrorCode.E157, HttpStatus.NOT_FOUND);
      }
      if (paymentRequest.status === PaymentRequestStatus.CANCELLED) {
        throw new AppException(ErrorCode.E158, HttpStatus.CONFLICT);
      }

      await tx
        .delete(paymentRequestFiles)
        .where(
          and(
            eq(paymentRequestFiles.paymentRequestId, paymentRequestId),
            notInArray(paymentRequestFiles.fileId, fileIds),
          ),
        );

      if (fileIds.length > 0) {
        await tx
          .insert(paymentRequestFiles)
          .values(fileIds.map((fileId) => ({ paymentRequestId, fileId })))
          .onConflictDoNothing();
      }
    });
  }

  async updatePaymentRequestUrgency(
    paymentRequestId: string,
    body: UpdatePaymentRequestUrgencyReq,
  ): Promise<void> {
    await this.ensurePaymentRequestStatus(
      paymentRequestId,
      OPEN_PAYMENT_REQUEST_STATUSES,
    );

    await this.db
      .update(paymentRequests)
      .set({ isUrgent: body.isUrgent })
      .where(eq(paymentRequests.id, paymentRequestId));
  }

  async getPaymentRequestLogs(
    paymentRequestId: string,
    query: GetPaymentRequestLogsReq,
  ): Promise<OffsetPaginatedDto<PaymentRequestLogRes>> {
    await this.ensurePaymentRequestExists(paymentRequestId);

    const [requestLogs, [{ total }]] = await Promise.all([
      this.db.query.paymentRequestLogs.findMany({
        where: { paymentRequestId },
        with: { performerBy: true },
        orderBy: { createdAt: 'desc' },
        limit: query.limit,
        offset: getOffset(query),
      }),
      this.db
        .select({ total: count() })
        .from(paymentRequestLogs)
        .where(eq(paymentRequestLogs.paymentRequestId, paymentRequestId)),
    ]);

    return new OffsetPaginatedDto(
      z.array(paymentRequestLogResSchema).parse(requestLogs),
      new OffsetPaginationDto(total, query),
    );
  }

  async calculateSettledAmounts(
    executor: Database | DbTransaction,
    purchaseOrder: {
      currency: Currency;
      otherCost: number;
      advancePaymentAmount: number;
      items: {
        id: string;
        quantity: number;
        unitPrice: number | null;
        quotationUnit: string | null;
        vatPercent: number;
      }[];
    },
  ) {
    const purchaseOrderItemIds = purchaseOrder.items.map((item) => item.id);
    const [billedQuotationQuantityByItemId, receivedQuantityByItemId] =
      await Promise.all([
        getBilledQuotationQuantityByPurchaseOrderItemId(
          executor,
          purchaseOrderItemIds,
        ),
        getReceivedQuantityByPurchaseOrderItemId(executor, {
          purchaseOrderItemIds,
          statuses: [InventoryDocumentStatus.POSTED],
        }),
      ]);

    return calculatePurchaseOrderAmounts({
      ...purchaseOrder,
      items: purchaseOrder.items.map((item) => ({
        id: item.id,
        quantity: item.quotationUnit
          ? (billedQuotationQuantityByItemId.get(item.id) ?? 0)
          : (receivedQuantityByItemId.get(item.id) ?? 0),
        unitPrice: item.unitPrice,
        vatPercent: item.vatPercent,
      })),
    });
  }

  async releaseOrder(
    tx: DbTransaction,
    purchaseOrderId: string,
    userId: string,
    reason: string,
  ): Promise<void> {
    const orderRequests = await tx
      .selectDistinct({
        id: paymentRequests.id,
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
      );

    if (
      orderRequests.some(
        (request) => request.status === PaymentRequestStatus.PAID,
      )
    ) {
      throw new AppException(ErrorCode.E284, HttpStatus.CONFLICT);
    }

    for (const orderRequest of orderRequests) {
      const [otherOrderLine] = await tx
        .select({ id: paymentRequestItems.id })
        .from(paymentRequestItems)
        .where(
          and(
            eq(paymentRequestItems.paymentRequestId, orderRequest.id),
            ne(paymentRequestItems.purchaseOrderId, purchaseOrderId),
          ),
        )
        .limit(1);

      if (!otherOrderLine) {
        await this.markCancelled(tx, orderRequest.id, userId, reason);
        continue;
      }
      if (orderRequest.status === PaymentRequestStatus.PENDING) {
        throw new AppException(ErrorCode.E317, HttpStatus.CONFLICT);
      }

      await tx
        .delete(paymentRequestItems)
        .where(
          and(
            eq(paymentRequestItems.paymentRequestId, orderRequest.id),
            eq(paymentRequestItems.purchaseOrderId, purchaseOrderId),
          ),
        );
      await this.paymentRequestItemsService.refreshTotals(tx, orderRequest.id);
      await tx.insert(paymentRequestLogs).values({
        paymentRequestId: orderRequest.id,
        action: PaymentRequestLogAction.ITEMS_CHANGED,
        content: truncateLogContent(reason),
        performedBy: userId,
      });
    }
  }

  private async markCancelled(
    tx: DbTransaction,
    paymentRequestId: string,
    userId: string,
    reason: string,
  ): Promise<void> {
    await this.transitionStatus(
      tx,
      paymentRequestId,
      OPEN_PAYMENT_REQUEST_STATUSES,
      {
        status: PaymentRequestStatus.CANCELLED,
        cancelledBy: userId,
        cancelledAt: new Date(),
        cancellationReason: reason,
      },
    );

    await tx.insert(paymentRequestLogs).values({
      paymentRequestId,
      action: PaymentRequestLogAction.CANCELLED,
      content: truncateLogContent(`Hủy yêu cầu — lý do: ${reason}`),
      performedBy: userId,
    });
  }

  private async transitionStatus(
    tx: DbTransaction,
    paymentRequestId: string,
    fromStatuses: readonly PaymentRequestStatus[],
    values: Partial<typeof paymentRequests.$inferInsert>,
  ): Promise<void> {
    const updatedPaymentRequests = await tx
      .update(paymentRequests)
      .set(values)
      .where(
        and(
          eq(paymentRequests.id, paymentRequestId),
          inArray(paymentRequests.status, [...fromStatuses]),
        ),
      )
      .returning({ id: paymentRequests.id });

    if (updatedPaymentRequests.length === 0) {
      throw new AppException(ErrorCode.E158, HttpStatus.CONFLICT);
    }
  }

  private hasPurchaseOrderCode(keyword: string) {
    return inArray(
      paymentRequests.id,
      this.db
        .select({ id: paymentRequestItems.paymentRequestId })
        .from(paymentRequestItems)
        .innerJoin(
          purchaseOrders,
          eq(purchaseOrders.id, paymentRequestItems.purchaseOrderId),
        )
        .where(unaccentILike(purchaseOrders.code, keyword)),
    );
  }

  private async getPurchaseOrdersByRequestId(paymentRequestIds: string[]) {
    if (!paymentRequestIds.length) {
      return new Map<string, PurchaseOrderSelect[]>();
    }

    const requestOrders = await this.db
      .selectDistinct({
        paymentRequestId: paymentRequestItems.paymentRequestId,
        purchaseOrder: getTableColumns(purchaseOrders),
      })
      .from(paymentRequestItems)
      .innerJoin(
        purchaseOrders,
        eq(purchaseOrders.id, paymentRequestItems.purchaseOrderId),
      )
      .where(inArray(paymentRequestItems.paymentRequestId, paymentRequestIds));

    const ordersByRequestId = new Map<string, PurchaseOrderSelect[]>();
    for (const { paymentRequestId, purchaseOrder } of requestOrders) {
      const orders = ordersByRequestId.get(paymentRequestId) ?? [];
      orders.push(purchaseOrder);
      ordersByRequestId.set(paymentRequestId, orders);
    }
    for (const orders of ordersByRequestId.values()) {
      orders.sort((first, second) => first.code.localeCompare(second.code));
    }
    return ordersByRequestId;
  }

  private async ensurePaymentRequestExists(
    paymentRequestId: string,
  ): Promise<void> {
    const [paymentRequest] = await this.db
      .select({ id: paymentRequests.id })
      .from(paymentRequests)
      .where(eq(paymentRequests.id, paymentRequestId))
      .limit(1);

    if (!paymentRequest) {
      throw new AppException(ErrorCode.E157, HttpStatus.NOT_FOUND);
    }
  }

  private async ensurePaymentRequestStatus(
    paymentRequestId: string,
    allowedStatuses: readonly PaymentRequestStatus[],
  ): Promise<void> {
    const [paymentRequest] = await this.db
      .select({ status: paymentRequests.status })
      .from(paymentRequests)
      .where(eq(paymentRequests.id, paymentRequestId))
      .limit(1);

    if (!paymentRequest) {
      throw new AppException(ErrorCode.E157, HttpStatus.NOT_FOUND);
    }
    if (!allowedStatuses.includes(paymentRequest.status)) {
      throw new AppException(ErrorCode.E158, HttpStatus.CONFLICT);
    }
  }
}
