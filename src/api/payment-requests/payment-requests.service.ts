import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import { addDays } from 'date-fns';
import {
  and,
  count,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  lt,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';

import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { buildXlsxBuffer, XLSX_MIME } from '../../common/utils/excel.js';
import { extractPostgresError } from '../../common/utils/postgres-error.js';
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
  PaymentRequestStatus,
  PaymentTerm,
  paymentRequestFiles,
  paymentRequests,
  purchaseOrderItems,
  PurchaseOrderStatus,
  purchaseOrders,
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
  orderAggregateSubquery,
  orderReceivedQuantitySubquery,
} from '../purchase-orders/purchase-orders.query.js';
import type { CancelPaymentRequestReq } from './schemas/cancel-payment-request.req.schema.js';
import type { ExportPaymentRequestsReq } from './schemas/export-payment-requests.req.schema.js';
import type { GetPaymentRequestLogsReq } from './schemas/get-payment-request-logs.req.schema.js';
import type { GetPaymentRequestsReq } from './schemas/get-payment-requests.req.schema.js';
import { PagePaymentRequestResDto } from './dto/page-payment-request.res.dto.js';
import { PaymentRequestLogResDto } from './dto/payment-request-log.res.dto.js';
import { PaymentRequestResDto } from './dto/payment-request.res.dto.js';
import type { RejectPaymentRequestReq } from './schemas/reject-payment-request.req.schema.js';
import type { UpdatePaymentRequestExtraCostReq } from './schemas/update-payment-request-extra-cost.req.schema.js';
import type { UpdatePaymentRequestInvoiceReq } from './schemas/update-payment-request-invoice.req.schema.js';
import type { UpdatePaymentRequestNoteReq } from './schemas/update-payment-request-note.req.schema.js';
import type { UpdatePaymentRequestUrgencyReq } from './schemas/update-payment-request-urgency.req.schema.js';
import { PAYMENT_REQUEST_EXPORT_COLUMNS } from './payment-requests.export.js';

/** Số ngày tính hạn thanh toán từ `orderDate` của PO — `createIfOrderCompleted` là consumer thật
 * đầu tiên của `purchase_orders.paymentTerm`. */
const PAYMENT_TERM_DAYS: Record<PaymentTerm, number> = {
  [PaymentTerm.IMMEDIATE]: 0,
  [PaymentTerm.NET_15]: 15,
  [PaymentTerm.NET_30]: 30,
  [PaymentTerm.NET_60]: 60,
  [PaymentTerm.NET_90]: 90,
};

/** Trạng thái người mua còn được sửa phát sinh và (re)gửi đề nghị thanh toán (PH-134). */
const EDITABLE_PAYMENT_REQUEST_STATUSES: readonly PaymentRequestStatus[] = [
  PaymentRequestStatus.DRAFT,
  PaymentRequestStatus.REJECTED,
];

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

/** Số liệu chốt theo PO tại thời điểm sinh (hoặc sinh lại) YCTT. */
interface PaymentRequestSnapshot {
  requestedAmount: number;
  advancePaymentAmount: number;
  dueDate: Date;
}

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

@Injectable()
export class PaymentRequestsService {
  private static readonly MAX_EXPORT_ROWS = 10_000;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly filesService: FilesService,
  ) {}

  async getPaymentRequests(
    query: GetPaymentRequestsReq,
  ): Promise<OffsetPaginatedDto<PagePaymentRequestResDto>> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    const poCodeKeyword = query.poCode
      ? containsPattern(query.poCode)
      : undefined;

    const where = and(
      keyword
        ? or(
            unaccentILike(paymentRequests.code, keyword),
            unaccentILike(purchaseOrders.code, keyword),
            unaccentILike(paymentRequests.supplierInvoiceNo, keyword),
          )
        : undefined,
      poCodeKeyword
        ? unaccentILike(purchaseOrders.code, poCodeKeyword)
        : undefined,
      query.supplierId
        ? eq(purchaseOrders.supplierId, query.supplierId)
        : undefined,
      query.status ? eq(paymentRequests.status, query.status) : undefined,
      query.isUrgent !== undefined
        ? eq(paymentRequests.isUrgent, query.isUrgent)
        : undefined,
      query.startDate
        ? gte(paymentRequests.createdAt, startOfVnDay(query.startDate))
        : undefined,
      query.endDate
        ? lt(paymentRequests.createdAt, exclusiveEndOfDay(query.endDate))
        : undefined,
    );

    // `.select()` thay vì relational query: type của `purchaseOrders`/`paymentRequests` bị collapse
    // ngay ở `with:` một cấp. DTO (`PickType` trên Ref DTO) lọc field nào lộ ra ngoài.
    const [pagePaymentRequests, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: paymentRequests.id,
          code: paymentRequests.code,
          purchaseOrder: getTableColumns(purchaseOrders),
          supplier: getTableColumns(suppliers),
          currency: purchaseOrders.currency,
          exchangeRate: purchaseOrders.exchangeRate,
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
        })
        .from(paymentRequests)
        .innerJoin(
          purchaseOrders,
          eq(purchaseOrders.id, paymentRequests.purchaseOrderId),
        )
        .innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
        .where(where)
        .limit(query.limit)
        .offset(getOffset(query))
        .orderBy(desc(paymentRequests.createdAt)),
      // Không join `suppliers`: `where` chỉ tham chiếu `purchaseOrders`.
      this.db
        .select({ total: count() })
        .from(paymentRequests)
        .innerJoin(
          purchaseOrders,
          eq(purchaseOrders.id, paymentRequests.purchaseOrderId),
        )
        .where(where),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(PagePaymentRequestResDto, pagePaymentRequests, {
        excludeExtraneousValues: true,
      }),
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
            unaccentILike(purchaseOrders.code, keyword),
            unaccentILike(paymentRequests.supplierInvoiceNo, keyword),
          )
        : undefined,
      poCodeKeyword
        ? unaccentILike(purchaseOrders.code, poCodeKeyword)
        : undefined,
      query.supplierId
        ? eq(purchaseOrders.supplierId, query.supplierId)
        : undefined,
      query.status ? eq(paymentRequests.status, query.status) : undefined,
      query.isUrgent !== undefined
        ? eq(paymentRequests.isUrgent, query.isUrgent)
        : undefined,
      query.startDate
        ? gte(paymentRequests.createdAt, startOfVnDay(query.startDate))
        : undefined,
      query.endDate
        ? lt(paymentRequests.createdAt, exclusiveEndOfDay(query.endDate))
        : undefined,
    );

    const exportedPaymentRequests = await this.db
      .select({
        code: paymentRequests.code,
        poCode: purchaseOrders.code,
        supplier: getTableColumns(suppliers),
        currency: purchaseOrders.currency,
        requestedAmount: paymentRequests.requestedAmount,
        extraCost: paymentRequests.extraCost,
        extraCostNote: paymentRequests.extraCostNote,
        dueDate: paymentRequests.dueDate,
        status: paymentRequests.status,
        paidAt: paymentRequests.paidAt,
        cancellationReason: paymentRequests.cancellationReason,
        supplierInvoiceNo: paymentRequests.supplierInvoiceNo,
        isUrgent: paymentRequests.isUrgent,
        note: sql<
          string | null
        >`coalesce(${paymentRequests.note}, ${purchaseOrders.note})`,
        creatorName: users.fullName,
        createdAt: paymentRequests.createdAt,
      })
      .from(paymentRequests)
      .innerJoin(
        purchaseOrders,
        eq(purchaseOrders.id, paymentRequests.purchaseOrderId),
      )
      .innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
      .leftJoin(users, eq(users.id, paymentRequests.createdBy))
      .where(where)
      .orderBy(desc(paymentRequests.createdAt))
      .limit(PaymentRequestsService.MAX_EXPORT_ROWS);

    const buffer = await buildXlsxBuffer(
      'Yêu cầu thanh toán',
      PAYMENT_REQUEST_EXPORT_COLUMNS,
      exportedPaymentRequests,
    );
    const fileName = `yeu-cau-thanh-toan-${getFileTimestamp()}.xlsx`;

    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="${fileName}"`,
    });
  }

  /** Giữ relational query (không chuyển `.select()` như `getPaymentRequests` ở trên) —
   * `purchaseOrder.items` là quan hệ 1-nhiều và cần tự alias bảng `users` 3 lần
   * (`paidByUser`/`cancelledByUser`/`creatorBy`) nếu viết tay bằng `.select()`. */
  async getPaymentRequest(
    paymentRequestId: string,
  ): Promise<PaymentRequestResDto> {
    const paymentRequest = await this.db.query.paymentRequests.findFirst({
      where: { id: paymentRequestId },
      with: {
        purchaseOrder: {
          with: {
            supplier: true,
            assignedUser: true,
            items: {
              with: {
                purchaseRequestItem: {
                  with: { item: { with: { unit: true } } },
                },
              },
            },
          },
        },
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

    const purchaseOrder = paymentRequest.purchaseOrder;

    const settledAmounts = await this.calculateSettledAmounts(
      this.db,
      purchaseOrder,
    );

    const settledLineByItemId = new Map(
      settledAmounts.items.map((line) => [line.id, line]),
    );
    const items = purchaseOrder.items.map((item) => {
      const receivedQuotationQty = item.quotationUnit
        ? (settledAmounts.billedQuotationQuantityByItemId.get(item.id) ?? 0)
        : null;
      const receivedQty =
        settledAmounts.receivedQuantityByItemId.get(item.id) ?? 0;
      const settledLine = settledLineByItemId.get(item.id)!;

      return {
        id: item.id,
        supplyCode: item.purchaseRequestItem.item.code,
        supplyName: item.purchaseRequestItem.item.name,
        unit: item.purchaseRequestItem.item.unit.name,
        orderedQty: item.quantity,
        receivedQty,
        quotationUnit: item.quotationUnit,
        orderedQuotationQty: item.quotationQuantity,
        receivedQuotationQty,
        unitPrice: item.unitPrice ?? 0,
        lineTotal: settledLine.lineTotal,
        vatPercent: item.vatPercent,
        vatAmount: settledLine.vatAmount,
        amountWithVat: settledLine.amountWithVat,
      };
    });

    return plainToInstance(
      PaymentRequestResDto,
      {
        ...paymentRequest,
        supplier: purchaseOrder.supplier,
        purchaseOrderTotalAmount: settledTotalOf(paymentRequest),
        currency: purchaseOrder.currency,
        exchangeRate: purchaseOrder.exchangeRate,
        subtotal: settledAmounts.subtotal,
        vatAmount: settledAmounts.vatAmount,
        vatByRate: settledAmounts.vatByRate,
        advancePaymentNote: purchaseOrder.advancePaymentNote,
        purchaseOrderNote: purchaseOrder.note,
        otherCost: purchaseOrder.otherCost,
        otherCostNote: purchaseOrder.otherCostNote,
        items,
        createdBy: paymentRequest.creatorBy,
        sentBy: paymentRequest.sentByUser,
        rejectedBy: paymentRequest.rejectedByUser,
        paidBy: paymentRequest.paidByUser,
        cancelledBy: paymentRequest.cancelledByUser,
        files: paymentRequest.files.map((requestFile) => requestFile.file),
      },
      { excludeExtraneousValues: true },
    );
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

    await this.db.transaction((tx) =>
      this.markCancelled(tx, paymentRequestId, userId, body.reason),
    );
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
      // Khóa dòng YCTT để số tiền tạm ứng đọc ở dưới không bị `applyAdvancePayment` đổi xen giữa
      // (hai bên cùng ghi `requestedAmount`).
      await tx
        .select({ id: paymentRequests.id })
        .from(paymentRequests)
        .where(eq(paymentRequests.id, paymentRequestId))
        .for('update');

      const paymentRequest = await tx.query.paymentRequests.findFirst({
        columns: { status: true, advancePaymentAmount: true },
        where: { id: paymentRequestId },
        with: { purchaseOrder: { with: { items: true } } },
      });

      if (!paymentRequest) {
        throw new AppException(ErrorCode.E157, HttpStatus.NOT_FOUND);
      }
      if (!EDITABLE_PAYMENT_REQUEST_STATUSES.includes(paymentRequest.status)) {
        throw new AppException(ErrorCode.E158, HttpStatus.CONFLICT);
      }

      const { currency } = paymentRequest.purchaseOrder;
      const extraCost = roundDecimal(nextExtraCost, moneyDecimals(currency));
      const settledAmounts = await this.calculateSettledAmounts(tx, {
        ...paymentRequest.purchaseOrder,
        advancePaymentAmount: paymentRequest.advancePaymentAmount,
      });
      const requestedAmount = roundDecimal(
        settledAmounts.balanceDue + extraCost,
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
  ): Promise<OffsetPaginatedDto<PaymentRequestLogResDto>> {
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
      plainToInstance(PaymentRequestLogResDto, requestLogs, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, query),
    );
  }

  /** Tự sinh yêu cầu thanh toán khi PO đạt tiến độ COMPLETED (nhận đủ hàng) — gọi từ
   * `InventoryReceiptsService.postInventoryReceipt`, cùng transaction. Vô hại khi gọi lại nhiều
   * lần (kiểm `existing` + bắt `23505` — PO có thể nhận qua nhiều phiếu, kể cả 2 phiếu `post` gần
   * như đồng thời). Bỏ qua nếu PO không đủ điều kiện (`buildPaymentRequestSnapshot`) — chi tiết từng
   * trường hợp: `docs/CODEMAPS/purchasing.md`, mục "Yêu cầu thanh toán". */
  async createIfOrderCompleted(
    tx: DbTransaction,
    purchaseOrderId: string,
  ): Promise<void> {
    // Khóa dòng để `recreatePaymentRequest` chạy xen giữa không làm lệnh hồi sinh bên dưới thua điều
    // kiện trạng thái và hủy luôn phiếu nhập hay lệnh đóng PO đang gọi vào đây.
    const [existing] = await tx
      .select({ id: paymentRequests.id, status: paymentRequests.status })
      .from(paymentRequests)
      .where(eq(paymentRequests.purchaseOrderId, purchaseOrderId))
      .limit(1)
      .for('update');
    // YCTT đã huỷ (phiếu nhập bị huỷ rồi nhận lại đủ hàng) thì hồi sinh bên dưới; các trạng thái khác giữ nguyên.
    if (existing && existing.status !== PaymentRequestStatus.CANCELLED) {
      return;
    }

    const built = await this.buildPaymentRequestSnapshot(tx, purchaseOrderId);
    if (!built) {
      return;
    }

    if (existing) {
      await this.reviveCancelledPaymentRequest(
        tx,
        existing.id,
        built.snapshot,
        {
          content: `Tự động sinh lại yêu cầu thanh toán khi PO ${built.purchaseOrderCode} nhận đủ hàng`,
          performedBy: null,
        },
      );
      return;
    }
    await this.insertPaymentRequest(
      tx,
      purchaseOrderId,
      built.purchaseOrderCode,
      built.snapshot,
    );
  }

  /** Người dùng đưa YCTT đã huỷ về `DRAFT` (giữ số phiếu) khi PO vẫn `ORDERED` và đã nhận đủ hàng;
   * số liệu tính lại theo PO lúc bấm, chi phí phát sinh nhập lại từ đầu. Khoá dòng YCTT để lần tự
   * khôi phục trong `createIfOrderCompleted` chạy đồng thời không ghi đè nhau. */
  async recreatePaymentRequest(
    paymentRequestId: string,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [paymentRequest] = await tx
        .select({
          status: paymentRequests.status,
          purchaseOrderId: paymentRequests.purchaseOrderId,
        })
        .from(paymentRequests)
        .where(eq(paymentRequests.id, paymentRequestId))
        .limit(1)
        .for('update');

      if (!paymentRequest) {
        throw new AppException(ErrorCode.E157, HttpStatus.NOT_FOUND);
      }
      if (paymentRequest.status !== PaymentRequestStatus.CANCELLED) {
        throw new AppException(ErrorCode.E158, HttpStatus.CONFLICT);
      }

      const built = await this.buildPaymentRequestSnapshot(
        tx,
        paymentRequest.purchaseOrderId,
      );
      if (!built) {
        throw new AppException(ErrorCode.E329, HttpStatus.CONFLICT);
      }

      await this.reviveCancelledPaymentRequest(
        tx,
        paymentRequestId,
        built.snapshot,
        {
          content: `Tạo lại yêu cầu thanh toán cho PO ${built.purchaseOrderCode}`,
          performedBy: userId,
        },
      );
    });
  }

  /** Số liệu để sinh hoặc tạo lại YCTT của PO; `null` nếu PO không đủ điều kiện.
   *
   * Rules:
   * - PO phải còn `ORDERED`: PO còn treo phiếu nhập DRAFT lúc bị huỷ (`cancelPurchaseOrder` chỉ chặn
   *   khi đã có phiếu `POSTED`, `E124`) vẫn có thể `post` sau đó.
   * - PO phải có `paymentTerm` (gate `E156` cũ) và ít nhất một dòng; PO 0 dòng lọt qua so sánh
   *   received < ordered nên phải chặn riêng.
   * - Đã nhận đủ hàng; số đề nghị chi = tổng tiền theo số thực nhập − tiền đã tạm ứng (PH-128, PH-135). */
  private async buildPaymentRequestSnapshot(
    tx: DbTransaction,
    purchaseOrderId: string,
  ): Promise<{
    purchaseOrderCode: string;
    snapshot: PaymentRequestSnapshot;
  } | null> {
    // Cùng 2 subquery với `PurchaseOrdersService` để "COMPLETED" chỉ có một công thức.
    const orderedAgg = orderAggregateSubquery(tx);
    const receivedAgg = orderReceivedQuantitySubquery(tx);

    const [purchaseOrder] = await tx
      .select({
        code: purchaseOrders.code,
        status: purchaseOrders.status,
        orderDate: purchaseOrders.orderDate,
        paymentTerm: purchaseOrders.paymentTerm,
        advancePaymentAmount: purchaseOrders.advancePaymentAmount,
        orderedQuantity:
          sql<number>`coalesce(${orderedAgg.orderedQuantity}, 0)`.mapWith(
            Number,
          ),
        currency: purchaseOrders.currency,
        otherCost: purchaseOrders.otherCost,
        receivedQuantity:
          sql<number>`coalesce(${receivedAgg.receivedQuantity}, 0)`.mapWith(
            Number,
          ),
      })
      .from(purchaseOrders)
      .leftJoin(orderedAgg, eq(orderedAgg.purchaseOrderId, purchaseOrders.id))
      .leftJoin(receivedAgg, eq(receivedAgg.purchaseOrderId, purchaseOrders.id))
      .where(eq(purchaseOrders.id, purchaseOrderId));

    if (
      purchaseOrder?.status !== PurchaseOrderStatus.ORDERED ||
      !purchaseOrder.paymentTerm ||
      purchaseOrder.orderedQuantity <= 0 ||
      purchaseOrder.receivedQuantity < purchaseOrder.orderedQuantity
    ) {
      return null;
    }

    const orderItems = await tx
      .select({
        id: purchaseOrderItems.id,
        quantity: purchaseOrderItems.quantity,
        unitPrice: purchaseOrderItems.unitPrice,
        quotationUnit: purchaseOrderItems.quotationUnit,
        vatPercent: purchaseOrderItems.vatPercent,
      })
      .from(purchaseOrderItems)
      .where(eq(purchaseOrderItems.purchaseOrderId, purchaseOrderId));
    const { balanceDue } = await this.calculateSettledAmounts(tx, {
      ...purchaseOrder,
      items: orderItems,
    });

    return {
      purchaseOrderCode: purchaseOrder.code,
      snapshot: {
        requestedAmount: balanceDue,
        advancePaymentAmount: purchaseOrder.advancePaymentAmount,
        dueDate: addDays(
          purchaseOrder.orderDate,
          PAYMENT_TERM_DAYS[purchaseOrder.paymentTerm],
        ),
      },
    };
  }

  /** `purchase_order_id` unique → không chèn dòng mới, đưa bản ghi đã huỷ về `DRAFT` với số liệu
   * hiện tại. Điều kiện `CANCELLED` nằm trong UPDATE: bên thua cuộc đua nhận E158. */
  private async reviveCancelledPaymentRequest(
    tx: DbTransaction,
    paymentRequestId: string,
    snapshot: PaymentRequestSnapshot,
    logEntry: { content: string; performedBy: string | null },
  ): Promise<void> {
    await this.transitionStatus(
      tx,
      paymentRequestId,
      [PaymentRequestStatus.CANCELLED],
      {
        ...snapshot,
        status: PaymentRequestStatus.DRAFT,
        extraCost: 0,
        extraCostNote: null,
        sentBy: null,
        sentAt: null,
        rejectedBy: null,
        rejectedAt: null,
        rejectionReason: null,
        cancelledBy: null,
        cancelledAt: null,
        cancellationReason: null,
      },
    );

    await tx.insert(paymentRequestLogs).values({
      paymentRequestId,
      action: PaymentRequestLogAction.CREATED,
      ...logEntry,
    });
  }

  private async insertPaymentRequest(
    tx: DbTransaction,
    purchaseOrderId: string,
    purchaseOrderCode: string,
    snapshot: PaymentRequestSnapshot,
  ): Promise<void> {
    const code = await generateDocumentCode(tx, DocumentType.PAYMENT_REQUEST);
    try {
      const [created] = await tx
        .insert(paymentRequests)
        .values({ ...snapshot, code, purchaseOrderId })
        .returning({ id: paymentRequests.id });

      if (created) {
        await tx.insert(paymentRequestLogs).values({
          paymentRequestId: created.id,
          action: PaymentRequestLogAction.CREATED,
          content: `Tự động sinh yêu cầu thanh toán khi PO ${purchaseOrderCode} nhận đủ hàng`,
          performedBy: null,
        });
      }
    } catch (error) {
      // 2 phiếu nhập của cùng PO `post` gần như đồng thời có thể cùng lọt qua check `existing` ở
      // trên trước khi bên kia commit — `purchase_order_id` unique chặn dòng thứ hai bằng 23505,
      // coi như đã tồn tại (không throw) thay vì làm rollback cả transaction `postInventoryReceipt`.
      if (extractPostgresError(error)?.code !== '23505') {
        throw error;
      }
    }
  }

  /** Số tiền chốt của YCTT theo số thực nhập (PH-135): dòng PO có ĐVBG tính đơn giá × SL ĐVBG thực
   * nhập (đã trừ hàng trả NCC theo tỉ lệ), dòng còn lại đơn giá × SL thực nhập (đã trừ hàng trả NCC);
   * rồi cộng VAT, chi phí khác, trừ tạm ứng. Trả thêm SL ĐVBG thực nhập theo từng dòng để hiển thị đối chiếu. */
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

    const amounts = calculatePurchaseOrderAmounts({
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

    return {
      ...amounts,
      billedQuotationQuantityByItemId,
      receivedQuantityByItemId,
    };
  }

  /** Tổng tiền hàng đã chốt (đề nghị chi + tạm ứng − chi phí phát sinh) của YCTT chưa huỷ của PO;
   * null khi chưa có YCTT. Không gồm chi phí phát sinh (PH-131) để tạm ứng không được vượt tiền hàng. */
  async getSettledTotalAmount(
    tx: DbTransaction,
    purchaseOrderId: string,
  ): Promise<number | null> {
    const [paymentRequest] = await tx
      .select({
        requestedAmount: paymentRequests.requestedAmount,
        advancePaymentAmount: paymentRequests.advancePaymentAmount,
        extraCost: paymentRequests.extraCost,
        status: paymentRequests.status,
      })
      .from(paymentRequests)
      .where(eq(paymentRequests.purchaseOrderId, purchaseOrderId))
      .limit(1);

    if (
      !paymentRequest ||
      paymentRequest.status === PaymentRequestStatus.CANCELLED
    ) {
      return null;
    }
    return settledTotalOf(paymentRequest);
  }

  /** Đồng bộ tiền tạm ứng của PO sang YCTT (PH-128) — chạy trong transaction của
   * `PurchaseOrdersService.updatePurchaseOrderAdvancePayment`. Không có YCTT hoặc đã huỷ thì bỏ qua
   * (YCTT huỷ sẽ sinh lại theo số PO lúc đó); `PAID` thì chặn (`E284`) vì tiền đã chi, `PENDING` thì chặn (`E317`) vì kế toán đang duyệt. */
  async applyAdvancePayment(
    tx: DbTransaction,
    input: {
      purchaseOrderId: string;
      advancePaymentAmount: number;
      balanceDue: number;
      currency: Currency;
      userId: string;
    },
  ): Promise<void> {
    // Khóa dòng YCTT: `send`/`mark-paid` đồng thời phải chờ, nên trạng thái đọc ở đây còn đúng lúc ghi.
    const [existing] = await tx
      .select({
        id: paymentRequests.id,
        status: paymentRequests.status,
        extraCost: paymentRequests.extraCost,
      })
      .from(paymentRequests)
      .where(eq(paymentRequests.purchaseOrderId, input.purchaseOrderId))
      .limit(1)
      .for('update');

    if (!existing || existing.status === PaymentRequestStatus.CANCELLED) {
      return;
    }
    if (existing.status === PaymentRequestStatus.PAID) {
      throw new AppException(ErrorCode.E284, HttpStatus.CONFLICT);
    }
    // Kế toán đang duyệt số đề nghị chi đã gửi — chỉ sửa được khi YCTT còn ở người mua (nháp/bị từ chối).
    if (existing.status === PaymentRequestStatus.PENDING) {
      throw new AppException(ErrorCode.E317, HttpStatus.CONFLICT);
    }

    // Chi phí phát sinh (PH-131) cộng vào số đề nghị chi, không bị tạm ứng bù trừ.
    const requestedAmount = roundDecimal(input.balanceDue + existing.extraCost);
    const unit = input.currency === Currency.VND ? 'đ' : input.currency;
    if (requestedAmount < 0) {
      throw new AppException(ErrorCode.E328, HttpStatus.UNPROCESSABLE_ENTITY);
    }

    await this.transitionStatus(
      tx,
      existing.id,
      EDITABLE_PAYMENT_REQUEST_STATUSES,
      {
        advancePaymentAmount: input.advancePaymentAmount,
        requestedAmount,
      },
    );

    await tx.insert(paymentRequestLogs).values({
      paymentRequestId: existing.id,
      action: PaymentRequestLogAction.ADVANCE_PAYMENT_UPDATED,
      content: `Cập nhật tiền tạm ứng ${formatDecimal(input.advancePaymentAmount)} ${unit}, còn lại phải thanh toán ${formatDecimal(requestedAmount)} ${unit}${existing.extraCost !== 0 ? ` (đã gồm chi phí phát sinh ${formatDecimal(existing.extraCost)} ${unit})` : ''}`,
      performedBy: input.userId,
    });
  }

  /** Huỷ YCTT của PO khi nguồn của nó bị huỷ (phiếu nhập đã ghi sổ, hoặc chính PO) — chạy trong
   * transaction của bên gọi. Không có YCTT hoặc đã huỷ thì bỏ qua; `PAID` thì chặn (`E284`) vì tiền
   * đã chi. Nguồn gọi truyền `reason` để log nêu rõ vì sao. */
  async cancelForOrder(
    tx: DbTransaction,
    purchaseOrderId: string,
    userId: string,
    reason: string,
  ): Promise<void> {
    const existing = await tx.query.paymentRequests.findFirst({
      columns: { id: true, status: true },
      where: { purchaseOrderId },
    });

    if (!existing || existing.status === PaymentRequestStatus.CANCELLED) {
      return;
    }
    if (existing.status === PaymentRequestStatus.PAID) {
      throw new AppException(ErrorCode.E284, HttpStatus.CONFLICT);
    }

    await this.markCancelled(tx, existing.id, userId, reason);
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
