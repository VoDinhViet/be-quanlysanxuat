import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Patch,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { XLSX_MIME } from '../../common/utils/excel.js';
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
import { OverduePaymentRequestResDto } from './dto/overdue-payment-request.res.dto.js';
import { PagePaymentRequestResDto } from './dto/page-payment-request.res.dto.js';
import { PaymentRequestLogResDto } from './dto/payment-request-log.res.dto.js';
import { PaymentRequestResDto } from './dto/payment-request.res.dto.js';
import { PaymentRequestValueSummaryResDto } from './dto/payment-request-value-summary.res.dto.js';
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
import { PaymentRequestPdfService } from './payment-request-pdf.service.js';
import { PaymentRequestsService } from './payment-requests.service.js';
import { PaymentRequestsSummaryService } from './payment-requests-summary.service.js';

@ApiTags('Payment Requests')
@Controller('payment-requests')
export class PaymentRequestsController {
  constructor(
    private readonly paymentRequestsService: PaymentRequestsService,
    private readonly paymentRequestsSummaryService: PaymentRequestsSummaryService,
    private readonly paymentRequestPdfService: PaymentRequestPdfService,
  ) {}

  @Get()
  @Permissions('purchasing:read')
  @ApiAuth({
    type: PagePaymentRequestResDto,
    summary: 'List yêu cầu thanh toán',
    isPaginated: true,
  })
  getPaymentRequests(
    @Query({ schema: getPaymentRequestsReqSchema })
    query: GetPaymentRequestsReq,
  ): Promise<OffsetPaginatedDto<PagePaymentRequestResDto>> {
    return this.paymentRequestsService.getPaymentRequests(query);
  }

  // Khai trước ':paymentRequestId' để 'export', 'overdue' và 'value-summary' không bị bắt nhầm
  // thành id.
  @Get('export')
  @Permissions('purchasing:read')
  @ApiAuth({
    summary:
      'Xuất Excel danh sách yêu cầu thanh toán — cùng bộ lọc GET /payment-requests, không phân trang',
    fileType: XLSX_MIME,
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
    type: OverduePaymentRequestResDto,
    isArray: true,
    summary:
      'Draft, pending or rejected payment requests past their due date, most overdue first',
  })
  getOverduePaymentRequests(
    @Query({ schema: getOverduePaymentRequestsReqSchema })
    query: GetOverduePaymentRequestsReq,
  ): Promise<OverduePaymentRequestResDto[]> {
    return this.paymentRequestsSummaryService.getOverduePaymentRequests(query);
  }

  @Get('value-summary')
  @Permissions('purchasing:read')
  @ApiAuth({
    type: PaymentRequestValueSummaryResDto,
    isArray: true,
    summary:
      'Payment request count and requested amount per status, optionally for one status or a created date range',
  })
  getPaymentRequestValueSummary(
    @Query({ schema: getPaymentRequestValueSummaryReqSchema })
    query: GetPaymentRequestValueSummaryReq,
  ): Promise<PaymentRequestValueSummaryResDto[]> {
    return this.paymentRequestsSummaryService.getValueSummary(query);
  }

  @Get(':paymentRequestId')
  @Permissions('purchasing:read')
  @ApiAuth({
    type: PaymentRequestResDto,
    summary: 'Chi tiết yêu cầu thanh toán',
  })
  getPaymentRequest(
    @UUIDParam('paymentRequestId') paymentRequestId: string,
  ): Promise<PaymentRequestResDto> {
    return this.paymentRequestsService.getPaymentRequest(paymentRequestId);
  }

  @Get(':paymentRequestId/export-pdf')
  @Permissions('purchasing:read')
  @ApiAuth({
    summary: 'Xuất PDF phiếu đề nghị thanh toán',
    fileType: 'application/pdf',
  })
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

  @Post(':paymentRequestId/recreate')
  @Permissions('purchasing:approve')
  @ApiAuth({
    summary:
      'Tạo lại yêu cầu thanh toán đã huỷ — CANCELLED → DRAFT khi PO còn ORDERED và đã nhận đủ hàng',
    statusCode: HttpStatus.NO_CONTENT,
  })
  recreatePaymentRequest(
    @UUIDParam('paymentRequestId') paymentRequestId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.paymentRequestsService.recreatePaymentRequest(
      paymentRequestId,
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
    type: PaymentRequestLogResDto,
    summary:
      'Lịch sử thao tác của yêu cầu thanh toán — thời gian, người thực hiện, hành động, nội dung',
    isPaginated: true,
  })
  getPaymentRequestLogs(
    @UUIDParam('paymentRequestId') paymentRequestId: string,
    @Query({ schema: getPaymentRequestLogsReqSchema })
    query: GetPaymentRequestLogsReq,
  ): Promise<OffsetPaginatedDto<PaymentRequestLogResDto>> {
    return this.paymentRequestsService.getPaymentRequestLogs(
      paymentRequestId,
      query,
    );
  }
}
