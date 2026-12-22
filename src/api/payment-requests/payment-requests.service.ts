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
import {
  calculatePurchaseOrderAmounts,
  getBilledQuotationQuantityByPurchaseOrderItemId,
  getReceivedQuantityByPurchaseOrderItemId,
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

/** Chưa chi và chưa huỷ — còn huỷ được và đổi được mức độ gấp. */
const OPEN_PAYMENT_REQUEST_STATUSES: readonly PaymentRequestStatus[] = [
  PaymentRequestStatus.DRAFT,
  PaymentRequestStatus.PENDING,
  PaymentRequestStatus.REJECTED,
];

/** Mọi trạng thái trừ `CANCELLED` — ghi chú và số hóa đơn vẫn sửa được sau khi đã chi. */
const NON_CANCELLED_PAYMENT_REQUEST_STATUSES: readonly PaymentRequestStatus[] =
  Object.values(PaymentRequestStatus).filter(
    (status) => status !== PaymentRequestStatus.CANCELLED,
  );

/** `payment_request_logs.content` là varchar(1000); lý do tối đa 1000 ký tự cộng tiền tố sẽ vượt. */
const MAX_LOG_CONTENT_LENGTH = 1000;

function truncateLogContent(content: string): string {
  return content.slice(0, MAX_LOG_CONTENT_LENGTH);
}

/** Tổng tiền hàng đã chốt: đề nghị chi + tạm ứng − chi phí phát sinh (phát sinh không phải tiền hàng). */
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

/** Ghép ghi chú của các PO trong phiếu, bỏ ô trống và trùng. */
function joinNotes(notes: (string | null)[]): string | null {
  return [...new Set(notes.filter(Boolean))].join(' · ') || null;
}

/** Dòng hàng nằm trong YCTT bị từ chối thì không lập YCTT khác được, nên để lâu phải nhắc. */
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
  // `rejectedAt` còn nguyên sau khi gửi lại, nên phải xét cả trạng thái.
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

    // `.select()` thay vì relational query: type của `paymentRequests` bị collapse ngay ở `with:`
    // một cấp. Schema response lọc field nào lộ ra ngoài.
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
      // Không join `suppliers`: `where` không tham chiếu bảng đó.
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

  /** Cắt im lặng ở `MAX_EXPORT_ROWS`, không báo lỗi khi vượt trần. Bộ lọc tách riêng khỏi
   * `getPaymentRequests` dù trông giống nhau — hai route độc lập, sửa filter route nào chỉ route
   * đó đổi. */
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
    // Dòng hàng theo phiếu nhập rồi mã vật tư; chi phí khác và tạm ứng nằm cuối.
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

  /** Người mua đề nghị thanh toán (PH-134): `DRAFT`/`REJECTED` → `PENDING`, chuyển sang kế toán duyệt. */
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

  /** Kế toán/giám đốc từ chối thanh toán (PH-134): `PENDING` → `REJECTED` kèm lý do, người mua sửa
   * rồi đề nghị lại. Khác `cancel` — huỷ là kết thúc hẳn. */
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

  /** Chi phí phát sinh sau khi đặt hàng (giao ngoài giờ, bốc dỡ...); chỉ sửa khi người mua còn
   * đang xử lý (`DRAFT`/`REJECTED`) để kế toán duyệt trên số cố định. */
  async updatePaymentRequestExtraCost(
    paymentRequestId: string,
    body: UpdatePaymentRequestExtraCostReq,
    userId: string,
  ): Promise<void> {
    const nextExtraCost = body.extraCost ?? 0;
    const nextExtraCostNote = body.extraCostNote?.trim() || null;

    await this.db.transaction(async (tx) => {
      // Khoá dòng YCTT để tổng các dòng đọc ở dưới không bị đổi xen giữa.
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

      // Điều kiện trạng thái nằm ngay trong UPDATE để một lần `send` đồng thời không làm đổi số tiền
      // sau khi YCTT đã gửi kế toán.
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

  /** Số hóa đơn NCC do người dùng tự nhập; sửa được ở mọi trạng thái trừ `CANCELLED` (hóa đơn
   * thường về sau khi đã chi). Chuỗi rỗng coi như xoá. */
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

  /** Ghi chú của YCTT (PH-132) thay cho ô ghi chú PO: chưa có thì màn hình/bản in/Excel hiện ghi chú
   * của PO. Sửa được ở mọi trạng thái trừ `CANCELLED`; chuỗi rỗng coi như xoá. */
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

  /**
   * Thay danh sách file đính kèm của yêu cầu thanh toán.
   *
   * Rules:
   * - Chỉ xoá file bị bỏ và thêm file mới, không xoá hết rồi ghi lại, để file cũ giữ `createdAt` và
   *   danh sách không đổi thứ tự.
   * - Khoá dòng phiếu để không lọt qua lúc `cancel` đang chạy.
   */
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

  /** Đánh dấu YCTT gấp / bình thường (PH-133); đổi được khi chưa chi hoặc huỷ (`DRAFT`/`PENDING`/
   * `REJECTED`) vì sau đó mức độ ưu tiên không còn ý nghĩa. */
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

  /** Số tiền của PO theo số thực nhập, cho xem trước khi đóng sớm (PH-135): dòng PO có ĐVBG tính đơn giá × SL ĐVBG thực
   * nhập (đã trừ hàng trả NCC theo tỉ lệ), dòng còn lại đơn giá × SL thực nhập (đã trừ hàng trả NCC);
   * rồi cộng VAT, chi phí khác, trừ tạm ứng. */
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

  /**
   * Gỡ một PO bị huỷ khỏi các YCTT — chạy trong transaction huỷ PO.
   *
   * Rules:
   * - PO đã nằm trong YCTT đã chi thì không huỷ được (`E284`).
   * - YCTT chỉ có PO này thì huỷ cả phiếu, giữ dòng làm lịch sử.
   * - YCTT gồm PO khác: bỏ các dòng của PO này; đang chờ duyệt thì chặn (`E317`).
   */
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

  /** Đổi YCTT sang `CANCELLED` và ghi log — dùng chung cho huỷ tay và huỷ theo PO/phiếu nhập. */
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

  /** UPDATE chỉ khi YCTT còn đúng ở `fromStatuses` — kiểm tra và ghi trong cùng một câu lệnh nên hai
   * thao tác đồng thời (kế toán xác nhận vs từ chối, người mua gửi vs huỷ) không ghi đè nhau; bên
   * thua nhận E158. Gọi trong transaction để log chỉ được ghi khi chuyển trạng thái thành công. */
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

  /** E157 nếu không có YCTT, E158 nếu trạng thái hiện tại không nằm trong `allowedStatuses`. */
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
