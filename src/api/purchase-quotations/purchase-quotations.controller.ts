import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { PurchaseChainNotesResDto } from '../purchase-notes/dto/purchase-chain-notes.res.dto.js';
import { PurchaseNotesService } from '../purchase-notes/purchase-notes.service.js';
import {
  approveQuotationReqSchema,
  type ApproveQuotationReq,
} from './schemas/approve-quotation.req.schema.js';
import {
  createQuotationReqSchema,
  type CreateQuotationReq,
} from './schemas/create-quotation.req.schema.js';
import {
  getQuotationStatusStatsReqSchema,
  type GetQuotationStatusStatsReq,
} from './schemas/get-quotation-status-stats.req.schema.js';
import {
  getQuotationLastPurchasesReqSchema,
  type GetQuotationLastPurchasesReq,
} from './schemas/get-quotation-last-purchases.req.schema.js';
import { QuotationLastPurchaseResDto } from './dto/quotation-last-purchase.res.dto.js';
import {
  getQuotationsReqSchema,
  type GetQuotationsReq,
} from './schemas/get-quotations.req.schema.js';
import { PageQuotationResDto } from './dto/page-quotation.res.dto.js';
import { QuotationItemResDto } from './dto/quotation-item.res.dto.js';
import { QuotationResDto } from './dto/quotation.res.dto.js';
import { QuotationStatusStatResDto } from './dto/quotation-status-stat.res.dto.js';
import {
  cancelQuotationReqSchema,
  type CancelQuotationReq,
} from './schemas/cancel-quotation.req.schema.js';
import {
  rejectQuotationReqSchema,
  type RejectQuotationReq,
} from './schemas/reject-quotation.req.schema.js';
import {
  updateQuotationReqSchema,
  type UpdateQuotationReq,
} from './schemas/update-quotation.req.schema.js';
import { PurchaseQuotationsService } from './purchase-quotations.service.js';
import { PurchaseQuotationsSummaryService } from './purchase-quotations-summary.service.js';

@ApiTags('Purchase Quotations')
@Controller('purchase-quotations')
export class PurchaseQuotationsController {
  constructor(
    private readonly purchaseQuotationsService: PurchaseQuotationsService,
    private readonly purchaseNotesService: PurchaseNotesService,
    private readonly purchaseQuotationsSummaryService: PurchaseQuotationsSummaryService,
  ) {}

  @Get()
  @Permissions('purchasing:read')
  @ApiAuth({
    type: PageQuotationResDto,
    summary: 'List báo giá (RFQ)',
    isPaginated: true,
  })
  getQuotations(
    @Query({ schema: getQuotationsReqSchema }) query: GetQuotationsReq,
  ): Promise<OffsetPaginatedDto<PageQuotationResDto>> {
    return this.purchaseQuotationsService.getQuotations(query);
  }

  @Get('last-purchases')
  @Permissions('purchasing:read')
  @ApiAuth({
    type: QuotationLastPurchaseResDto,
    summary:
      'Giá mua gần nhất của vật tư theo từng NCC (mới nhất trước), để tham khảo khi khai báo NCC',
    isArray: true,
  })
  getLastPurchases(
    @Query({ schema: getQuotationLastPurchasesReqSchema })
    query: GetQuotationLastPurchasesReq,
  ): Promise<QuotationLastPurchaseResDto[]> {
    return this.purchaseQuotationsService.getLastPurchases(query);
  }

  @Get('status-stats')
  @Permissions('purchasing:read')
  @ApiAuth({
    type: QuotationStatusStatResDto,
    isArray: true,
    summary:
      'Quotation (RFQ) counts per status, optionally within a created date range',
  })
  getQuotationStatusStats(
    @Query({ schema: getQuotationStatusStatsReqSchema })
    query: GetQuotationStatusStatsReq,
  ): Promise<QuotationStatusStatResDto[]> {
    return this.purchaseQuotationsSummaryService.getStatusStats(query);
  }

  @Get(':quotationId')
  @Permissions('purchasing:read')
  @ApiAuth({
    type: QuotationResDto,
    summary: 'Get báo giá detail',
  })
  getQuotation(
    @UUIDParam('quotationId') quotationId: string,
  ): Promise<QuotationResDto> {
    return this.purchaseQuotationsService.getQuotation(quotationId);
  }

  @Get(':quotationId/comparison')
  @Permissions('purchasing:read')
  @ApiAuth({
    type: QuotationItemResDto,
    summary: 'Bảng so sánh báo giá của RFQ',
    isArray: true,
  })
  getQuotationComparison(
    @UUIDParam('quotationId') quotationId: string,
  ): Promise<QuotationItemResDto[]> {
    return this.purchaseQuotationsService.getQuotationComparison(quotationId);
  }

  @Post()
  @Permissions('purchasing:create')
  @ApiAuth({
    summary:
      'Lập RFQ — chọn dòng ĐXMH đã duyệt, mỗi vật tư kèm danh sách NCC được hỏi giá',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createQuotation(
    @Body({ schema: createQuotationReqSchema }) body: CreateQuotationReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.purchaseQuotationsService.createQuotation(body, payload.userId);
  }

  @Patch(':quotationId')
  @Permissions('purchasing:update')
  @ApiAuth({
    summary:
      'Sửa RFQ (replace-all vật tư + NCC) — chỉ khi DRAFT hoặc REJECTED (REJECTED tự về DRAFT)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateQuotation(
    @UUIDParam('quotationId') quotationId: string,
    @Body({ schema: updateQuotationReqSchema }) body: UpdateQuotationReq,
  ): Promise<void> {
    return this.purchaseQuotationsService.updateQuotation(quotationId, body);
  }

  @Delete(':quotationId')
  @Permissions('purchasing:delete')
  @ApiAuth({
    summary: 'Xoá RFQ — chỉ khi DRAFT',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteQuotation(
    @UUIDParam('quotationId') quotationId: string,
  ): Promise<void> {
    return this.purchaseQuotationsService.deleteQuotation(quotationId);
  }

  @Post(':quotationId/send')
  @Permissions('purchasing:update')
  @ApiAuth({
    summary:
      'Gửi duyệt — DRAFT hoặc REJECTED → PENDING_APPROVAL (REJECTED = gửi duyệt lại)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  sendQuotation(
    @UUIDParam('quotationId') quotationId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.purchaseQuotationsService.sendQuotation(
      quotationId,
      payload.userId,
    );
  }

  @Post(':quotationId/approve')
  @Permissions('purchasing:approve')
  @ApiAuth({
    summary:
      'Duyệt — PENDING_APPROVAL → APPROVED, chọn NCC thắng thầu từng vật tư, tự sinh PO Draft',
    statusCode: HttpStatus.NO_CONTENT,
  })
  approveQuotation(
    @UUIDParam('quotationId') quotationId: string,
    @Body({ schema: approveQuotationReqSchema }) body: ApproveQuotationReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.purchaseQuotationsService.approveQuotation(
      quotationId,
      body,
      payload.userId,
    );
  }

  @Post(':quotationId/reject')
  @Permissions('purchasing:approve')
  @ApiAuth({
    summary: 'Từ chối — PENDING_APPROVAL → REJECTED, lý do bắt buộc',
    statusCode: HttpStatus.NO_CONTENT,
  })
  rejectQuotation(
    @UUIDParam('quotationId') quotationId: string,
    @Body({ schema: rejectQuotationReqSchema }) body: RejectQuotationReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.purchaseQuotationsService.rejectQuotation(
      quotationId,
      body,
      payload.userId,
    );
  }

  @Post(':quotationId/cancel')
  @Permissions('purchasing:approve')
  @ApiAuth({
    summary:
      'Huỷ RFQ đã duyệt — APPROVED → CANCELLED, lý do bắt buộc, xoá PO chờ xác nhận đã sinh (chặn nếu đã có PO ORDERED)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  cancelQuotation(
    @UUIDParam('quotationId') quotationId: string,
    @Body({ schema: cancelQuotationReqSchema }) body: CancelQuotationReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.purchaseQuotationsService.cancelQuotation(
      quotationId,
      body,
      payload.userId,
    );
  }

  @Get(':quotationId/related-notes')
  @Permissions('purchasing:read')
  @ApiAuth({
    type: PurchaseChainNotesResDto,
    summary:
      'Ghi chú gộp của toàn bộ chứng từ liên quan trong chuỗi mua hàng (ĐXMH/Đơn mua/Kho)',
  })
  getRelatedNotes(
    @UUIDParam('quotationId') quotationId: string,
  ): Promise<PurchaseChainNotesResDto> {
    return this.purchaseNotesService.getChainNotesFromQuotation(quotationId);
  }
}
