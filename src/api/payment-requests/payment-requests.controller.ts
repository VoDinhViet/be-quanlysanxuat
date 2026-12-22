import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Patch,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';

import {
  type PageOptions,
  pageOptionsSchema,
} from '../../common/schemas/page-options.schema.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import {
  updateDocumentFilesReqSchema,
  type UpdateDocumentFilesReq,
} from '../files/schemas/update-document-files.req.schema.js';
import {
  cancelPaymentRequestReqSchema,
  type CancelPaymentRequestReq,
} from './schemas/cancel-payment-request.req.schema.js';
import {
  exportPaymentRequestsReqSchema,
  type ExportPaymentRequestsReq,
} from './schemas/export-payment-requests.req.schema.js';
import {
  getOverduePaymentRequestsReqSchema,
  type GetOverduePaymentRequestsReq,
} from './schemas/get-overdue-payment-requests.req.schema.js';
import {
  getPaymentRequestLogsReqSchema,
  type GetPaymentRequestLogsReq,
} from './schemas/get-payment-request-logs.req.schema.js';
import {
  getPaymentRequestValueSummaryReqSchema,
  type GetPaymentRequestValueSummaryReq,
} from './schemas/get-payment-request-value-summary.req.schema.js';
import {
  getPaymentRequestsReqSchema,
  type GetPaymentRequestsReq,
} from './schemas/get-payment-requests.req.schema.js';
import {
  rejectPaymentRequestReqSchema,
  type RejectPaymentRequestReq,
} from './schemas/reject-payment-request.req.schema.js';
import {
  updatePaymentRequestUrgencyReqSchema,
  type UpdatePaymentRequestUrgencyReq,
} from './schemas/update-payment-request-urgency.req.schema.js';
import {
  updatePaymentRequestInvoiceReqSchema,
  type UpdatePaymentRequestInvoiceReq,
} from './schemas/update-payment-request-invoice.req.schema.js';
import {
  updatePaymentRequestNoteReqSchema,
  type UpdatePaymentRequestNoteReq,
} from './schemas/update-payment-request-note.req.schema.js';
import {
  updatePaymentRequestExtraCostReqSchema,
  type UpdatePaymentRequestExtraCostReq,
} from './schemas/update-payment-request-extra-cost.req.schema.js';
import {
  addPaymentRequestItemsReqSchema,
  type AddPaymentRequestItemsReq,
} from './schemas/add-payment-request-items.req.schema.js';
import {
  createPaymentRequestReqSchema,
  type CreatePaymentRequestReq,
} from './schemas/create-payment-request.req.schema.js';
import {
  getBillableItemsReqSchema,
  type GetBillableItemsReq,
} from './schemas/get-billable-items.req.schema.js';
import {
  updatePaymentRequestItemReqSchema,
  type UpdatePaymentRequestItemReq,
} from './schemas/update-payment-request-item.req.schema.js';
import type { BillableItemsRes } from './schemas/billable-items.res.schema.js';
import type { BillableReceiptRes } from './schemas/billable-receipt.res.schema.js';
import { PaymentRequestItemsService } from './payment-request-items.service.js';
import { PaymentRequestPdfService } from './payment-request-pdf.service.js';
import { PaymentRequestsService } from './payment-requests.service.js';
import { PaymentRequestsSummaryService } from './payment-requests-summary.service.js';
import type { OverduePaymentRequestRes } from './schemas/overdue-payment-request.res.schema.js';
import type { PagePaymentRequestRes } from './schemas/page-payment-request.res.schema.js';
import type { PaymentRequestLogRes } from './schemas/payment-request-log.res.schema.js';
import type { PaymentRequestValueSummaryRes } from './schemas/payment-request-value-summary.res.schema.js';
import type { PaymentRequestRes } from './schemas/payment-request.res.schema.js';

@Controller('payment-requests')
export class PaymentRequestsController {
  constructor(
    private readonly paymentRequestsService: PaymentRequestsService,
    private readonly paymentRequestItemsService: PaymentRequestItemsService,
    private readonly paymentRequestsSummaryService: PaymentRequestsSummaryService,
    private readonly paymentRequestPdfService: PaymentRequestPdfService,
  ) {}

  @Get()
  @Permissions('purchasing:read')
  @ApiAuth({ summary: 'List yêu cầu thanh toán' })
  getPaymentRequests(
    @Query({ schema: getPaymentRequestsReqSchema })
    query: GetPaymentRequestsReq,
  ): Promise<OffsetPaginatedDto<PagePaymentRequestRes>> {
    return this.paymentRequestsService.getPaymentRequests(query);
  }

  @Post()
  @Permissions('purchasing:create')
  @ApiAuth({
    summary: 'Tạo yêu cầu thanh toán của một NCC từ các dòng phiếu nhập',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createPaymentRequest(
    @Body({ schema: createPaymentRequestReqSchema })
    body: CreatePaymentRequestReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.paymentRequestItemsService.createPaymentRequest(
      body,
      payload.userId,
    );
  }

  // Khai trước ':paymentRequestId' để 'billable-items', 'export', 'overdue' và 'value-summary' không
  // bị bắt nhầm thành id.
  @Get('billable-receipts')
  @Permissions('purchasing:read')
  @ApiAuth({ summary: 'Phiếu nhập còn hàng chưa đề nghị thanh toán' })
  getBillableReceipts(
    @Query({ schema: pageOptionsSchema }) query: PageOptions,
  ): Promise<OffsetPaginatedDto<BillableReceiptRes>> {
    return this.paymentRequestItemsService.getBillableReceipts(query);
  }

  @Get('billable-items')
  @Permissions('purchasing:read')
  @ApiAuth({
    summary: 'Dòng phiếu nhập và khoản phải trừ chưa đề nghị của một NCC',
  })
  getBillableItems(
    @Query({ schema: getBillableItemsReqSchema })
    query: GetBillableItemsReq,
  ): Promise<BillableItemsRes> {
    return this.paymentRequestItemsService.getBillableItems(query.supplierId);
  }

  @Get('export')
  @Permissions('purchasing:read')
  @ApiAuth({
    summary:
      'Xuất Excel danh sách yêu cầu thanh toán — cùng bộ lọc GET /payment-requests, không phân trang',
  })
  exportPaymentRequests(
    @Query({ schema: exportPaymentRequestsReqSchema })
    query: ExportPaymentRequestsReq,
  ): Promise<StreamableFile> {
    return this.paymentRequestsService.exportPaymentRequests(query);
  }

  @Get('overdue')
  @Permissions('purchasing:read')
  @ApiAuth({
    summary:
      'Draft, pending or rejected payment requests past their due date, most overdue first',
  })
  getOverduePaymentRequests(
    @Query({ schema: getOverduePaymentRequestsReqSchema })
    query: GetOverduePaymentRequestsReq,
  ): Promise<OverduePaymentRequestRes[]> {
    return this.paymentRequestsSummaryService.getOverduePaymentRequests(query);
  }

  @Get('value-summary')
  @Permissions('purchasing:read')
  @ApiAuth({
    summary:
      'Payment request count and requested amount per status, optionally for one status or a created date range',
  })
  getPaymentRequestValueSummary(
    @Query({ schema: getPaymentRequestValueSummaryReqSchema })
    query: GetPaymentRequestValueSummaryReq,
  ): Promise<PaymentRequestValueSummaryRes[]> {
    return this.paymentRequestsSummaryService.getValueSummary(query);
  }

  @Get(':paymentRequestId')
  @Permissions('purchasing:read')
  @ApiAuth({ summary: 'Chi tiết yêu cầu thanh toán' })
  getPaymentRequest(
    @UUIDParam('paymentRequestId') paymentRequestId: string,
  ): Promise<PaymentRequestRes> {
    return this.paymentRequestsService.getPaymentRequest(paymentRequestId);
  }

  @Get(':paymentRequestId/export-pdf')
  @Permissions('purchasing:read')
  @ApiAuth({ summary: 'Xuất PDF phiếu đề nghị thanh toán' })
  exportPaymentRequestPdf(
    @UUIDParam('paymentRequestId') paymentRequestId: string,
  ): Promise<StreamableFile> {
    return this.paymentRequestPdfService.exportPaymentRequestPdf(
      paymentRequestId,
    );
  }

  @Post(':paymentRequestId/mark-paid')
  @Permissions('purchasing:approve')
  @ApiAuth({
    summary: 'Xác nhận thanh toán — PENDING → PAID',
    statusCode: HttpStatus.NO_CONTENT,
  })
  markPaymentRequestPaid(
    @UUIDParam('paymentRequestId') paymentRequestId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.paymentRequestsService.markPaymentRequestPaid(
      paymentRequestId,
      payload.userId,
    );
  }

  @Post(':paymentRequestId/send')
  @Permissions('purchasing:update')
  @ApiAuth({
    summary: 'Đề nghị thanh toán (gửi kế toán) — DRAFT/REJECTED → PENDING',
    statusCode: HttpStatus.NO_CONTENT,
  })
  sendPaymentRequest(
    @UUIDParam('paymentRequestId') paymentRequestId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.paymentRequestsService.sendPaymentRequest(
      paymentRequestId,
      payload.userId,
    );
  }

  @Post(':paymentRequestId/reject')
  @Permissions('purchasing:approve')
  @ApiAuth({
    summary:
      'Từ chối thanh toán — PENDING → REJECTED, lý do bắt buộc; người mua sửa rồi đề nghị lại',
    statusCode: HttpStatus.NO_CONTENT,
  })
  rejectPaymentRequest(
    @UUIDParam('paymentRequestId') paymentRequestId: string,
    @Body({ schema: rejectPaymentRequestReqSchema })
    body: RejectPaymentRequestReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.paymentRequestsService.rejectPaymentRequest(
      paymentRequestId,
      body,
      payload.userId,
    );
  }

  @Patch(':paymentRequestId/invoice')
  @Permissions('purchasing:update')
  @ApiAuth({
    summary:
      'Nhập/sửa số hóa đơn NCC của yêu cầu thanh toán — mọi trạng thái trừ CANCELLED',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updatePaymentRequestInvoice(
    @UUIDParam('paymentRequestId') paymentRequestId: string,
    @Body({ schema: updatePaymentRequestInvoiceReqSchema })
    body: UpdatePaymentRequestInvoiceReq,
  ): Promise<void> {
    return this.paymentRequestsService.updatePaymentRequestInvoice(
      paymentRequestId,
      body,
    );
  }

  @Patch(':paymentRequestId/note')
  @Permissions('purchasing:update')
  @ApiAuth({
    summary:
      'Nhập/sửa ghi chú của yêu cầu thanh toán — mọi trạng thái trừ CANCELLED',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updatePaymentRequestNote(
    @UUIDParam('paymentRequestId') paymentRequestId: string,
    @Body({ schema: updatePaymentRequestNoteReqSchema })
    body: UpdatePaymentRequestNoteReq,
  ): Promise<void> {
    return this.paymentRequestsService.updatePaymentRequestNote(
      paymentRequestId,
      body,
    );
  }

  @Patch(':paymentRequestId/files')
  @Permissions('purchasing:update')
  @ApiAuth({
    summary:
      'Thay danh sách ảnh/file đính kèm của yêu cầu thanh toán — mọi trạng thái trừ CANCELLED',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updatePaymentRequestFiles(
    @UUIDParam('paymentRequestId') paymentRequestId: string,
    @Body({ schema: updateDocumentFilesReqSchema })
    body: UpdateDocumentFilesReq,
  ): Promise<void> {
    return this.paymentRequestsService.updatePaymentRequestFiles(
      paymentRequestId,
      body,
    );
  }

  @Patch(':paymentRequestId/urgency')
  @Permissions('purchasing:update')
  @ApiAuth({
    summary:
      'Đánh dấu yêu cầu thanh toán gấp / bình thường — khi DRAFT, PENDING hoặc REJECTED',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updatePaymentRequestUrgency(
    @UUIDParam('paymentRequestId') paymentRequestId: string,
    @Body({ schema: updatePaymentRequestUrgencyReqSchema })
    body: UpdatePaymentRequestUrgencyReq,
  ): Promise<void> {
    return this.paymentRequestsService.updatePaymentRequestUrgency(
      paymentRequestId,
      body,
    );
  }

  @Patch(':paymentRequestId/extra-cost')
  @Permissions('purchasing:update')
  @ApiAuth({
    summary:
      'Nhập/sửa chi phí phát sinh sau đặt hàng của yêu cầu thanh toán — chỉ khi DRAFT hoặc REJECTED',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updatePaymentRequestExtraCost(
    @UUIDParam('paymentRequestId') paymentRequestId: string,
    @Body({ schema: updatePaymentRequestExtraCostReqSchema })
    body: UpdatePaymentRequestExtraCostReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.paymentRequestsService.updatePaymentRequestExtraCost(
      paymentRequestId,
      body,
      payload.userId,
    );
  }

  @Post(':paymentRequestId/items')
  @Permissions('purchasing:update')
  @ApiAuth({
    summary:
      'Thêm dòng phiếu nhập vào yêu cầu thanh toán — chỉ khi DRAFT hoặc REJECTED',
    statusCode: HttpStatus.NO_CONTENT,
  })
  addPaymentRequestItems(
    @UUIDParam('paymentRequestId') paymentRequestId: string,
    @Body({ schema: addPaymentRequestItemsReqSchema })
    body: AddPaymentRequestItemsReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.paymentRequestItemsService.addItems(
      paymentRequestId,
      body,
      payload.userId,
    );
  }

  @Patch(':paymentRequestId/items/:itemId')
  @Permissions('purchasing:update')
  @ApiAuth({
    summary: 'Sửa SL đề nghị của một dòng — chỉ khi DRAFT hoặc REJECTED',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updatePaymentRequestItem(
    @UUIDParam('paymentRequestId') paymentRequestId: string,
    @UUIDParam('itemId') itemId: string,
    @Body({ schema: updatePaymentRequestItemReqSchema })
    body: UpdatePaymentRequestItemReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.paymentRequestItemsService.updateItem(
      paymentRequestId,
      itemId,
      body,
      payload.userId,
    );
  }

  @Delete(':paymentRequestId/items/:itemId')
  @Permissions('purchasing:update')
  @ApiAuth({
    summary: 'Bỏ một dòng phiếu nhập — chỉ khi DRAFT hoặc REJECTED',
    statusCode: HttpStatus.NO_CONTENT,
  })
  removePaymentRequestItem(
    @UUIDParam('paymentRequestId') paymentRequestId: string,
    @UUIDParam('itemId') itemId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.paymentRequestItemsService.removeItem(
      paymentRequestId,
      itemId,
      payload.userId,
    );
  }

  @Post(':paymentRequestId/cancel')
  @Permissions('purchasing:approve')
  @ApiAuth({
    summary:
      'Huỷ yêu cầu thanh toán — DRAFT/PENDING/REJECTED → CANCELLED, lý do bắt buộc',
    statusCode: HttpStatus.NO_CONTENT,
  })
  cancelPaymentRequest(
    @UUIDParam('paymentRequestId') paymentRequestId: string,
    @Body({ schema: cancelPaymentRequestReqSchema })
    body: CancelPaymentRequestReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.paymentRequestsService.cancelPaymentRequest(
      paymentRequestId,
      body,
      payload.userId,
    );
  }

  @Get(':paymentRequestId/logs')
  @Permissions('purchasing:read')
  @ApiAuth({
    summary:
      'Lịch sử thao tác của yêu cầu thanh toán — thời gian, người thực hiện, hành động, nội dung',
  })
  getPaymentRequestLogs(
    @UUIDParam('paymentRequestId') paymentRequestId: string,
    @Query({ schema: getPaymentRequestLogsReqSchema })
    query: GetPaymentRequestLogsReq,
  ): Promise<OffsetPaginatedDto<PaymentRequestLogRes>> {
    return this.paymentRequestsService.getPaymentRequestLogs(
      paymentRequestId,
      query,
    );
  }
}
