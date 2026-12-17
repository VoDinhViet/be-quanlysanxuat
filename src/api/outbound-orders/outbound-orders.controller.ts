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
import { ApiTags } from '@nestjs/swagger';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { XLSX_MIME } from '../../common/utils/excel.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import {
  createOutboundOrderReqSchema,
  type CreateOutboundOrderReq,
} from './schemas/create-outbound-order.req.schema.js';
import {
  exportOutboundOrdersReqSchema,
  type ExportOutboundOrdersReq,
} from './schemas/export-outbound-orders.req.schema.js';
import {
  getOutboundOrderStatsReqSchema,
  type GetOutboundOrderStatsReq,
} from './schemas/get-outbound-order-stats.req.schema.js';
import {
  getOutboundOrdersReqSchema,
  type GetOutboundOrdersReq,
} from './schemas/get-outbound-orders.req.schema.js';
import {
  getPendingDeliveryOutboundOrdersReqSchema,
  type GetPendingDeliveryOutboundOrdersReq,
} from './schemas/get-pending-delivery-outbound-orders.req.schema.js';
import {
  getUnfulfilledOrderItemsReqSchema,
  type GetUnfulfilledOrderItemsReq,
} from './schemas/get-unfulfilled-order-items.req.schema.js';
import { OutboundOrderItemResDto } from './dto/outbound-order-item.res.dto.js';
import { OutboundOrderResDto } from './dto/outbound-order.res.dto.js';
import { PageOutboundOrderResDto } from './dto/page-outbound-order.res.dto.js';
import { PendingDeliveryOutboundOrderResDto } from './dto/pending-delivery-outbound-order.res.dto.js';
import {
  rejectOutboundOrderReqSchema,
  type RejectOutboundOrderReq,
} from './schemas/reject-outbound-order.req.schema.js';
import { UnfulfilledOrderItemResDto } from './dto/unfulfilled-order-item.res.dto.js';
import { OutboundOrderStatsResDto } from './dto/outbound-order-stats.res.dto.js';
import {
  updateOutboundOrderInvoiceReqSchema,
  type UpdateOutboundOrderInvoiceReq,
} from './schemas/update-outbound-order-invoice.req.schema.js';
import {
  updateOutboundOrderReqSchema,
  type UpdateOutboundOrderReq,
} from './schemas/update-outbound-order.req.schema.js';
import { OutboundOrderPdfService } from './outbound-order-pdf.service.js';
import { OutboundOrdersSummaryService } from './outbound-orders-summary.service.js';
import { OutboundOrdersService } from './outbound-orders.service.js';

@ApiTags('Outbound Orders')
@Controller('outbound-orders')
export class OutboundOrdersController {
  constructor(
    private readonly outboundOrdersService: OutboundOrdersService,
    private readonly outboundOrdersSummaryService: OutboundOrdersSummaryService,
    private readonly outboundOrderPdfService: OutboundOrderPdfService,
  ) {}

  @Get()
  @Permissions('outbound:read')
  @ApiAuth({
    type: PageOutboundOrderResDto,
    summary: 'List phiếu giao hàng (DO)',
    isPaginated: true,
  })
  getOutboundOrders(
    @Query({ schema: getOutboundOrdersReqSchema }) query: GetOutboundOrdersReq,
  ): Promise<OffsetPaginatedDto<PageOutboundOrderResDto>> {
    return this.outboundOrdersService.getOutboundOrders(query);
  }

  // Khai trước ':outboundOrderId' để 'stats' không bị bắt nhầm thành id.
  @Get('stats')
  @Permissions('outbound:read')
  @ApiAuth({
    type: OutboundOrderStatsResDto,
    summary:
      'Thống kê DO: tổng số và số DO đã giao chưa xuất hóa đơn — theo bộ lọc GET /outbound-orders trừ trạng thái, không phân trang',
  })
  getOutboundOrderStats(
    @Query({ schema: getOutboundOrderStatsReqSchema })
    query: GetOutboundOrderStatsReq,
  ): Promise<OutboundOrderStatsResDto> {
    return this.outboundOrdersService.getOutboundOrderStats(query);
  }

  // Khai trước ':outboundOrderId' để 'pending-delivery' không bị bắt nhầm thành id.
  @Get('pending-delivery')
  @Permissions('outbound:read')
  @ApiAuth({
    type: PendingDeliveryOutboundOrderResDto,
    summary:
      'Phiếu giao hàng (DO) đang chờ giao, đến hạn trong N ngày tới (kể cả đã quá hạn)',
    isArray: true,
  })
  getPendingDeliveryOutboundOrders(
    @Query({ schema: getPendingDeliveryOutboundOrdersReqSchema })
    query: GetPendingDeliveryOutboundOrdersReq,
  ): Promise<PendingDeliveryOutboundOrderResDto[]> {
    return this.outboundOrdersSummaryService.getPendingDeliveryOutboundOrders(
      query,
    );
  }

  @Get('unfulfilled-order-items')
  @Permissions('outbound:read')
  @ApiAuth({
    type: UnfulfilledOrderItemResDto,
    summary:
      'Bước "Chọn PO/Job cần giao" — dòng PO còn SL chưa giao của đơn đang sản xuất, lọc theo khách hàng / PO / Job / thành phẩm / còn có thể giao',
    isPaginated: true,
  })
  getUnfulfilledOrderItems(
    @Query({ schema: getUnfulfilledOrderItemsReqSchema })
    query: GetUnfulfilledOrderItemsReq,
  ): Promise<OffsetPaginatedDto<UnfulfilledOrderItemResDto>> {
    return this.outboundOrdersService.getUnfulfilledOrderItems(query);
  }

  // Khai trước ':outboundOrderId' để 'export' không bị bắt nhầm thành id (như
  // 'unfulfilled-order-items' ở trên).
  @Get('export')
  @Permissions('outbound:read')
  @ApiAuth({
    summary:
      'Xuất Excel danh sách phiếu giao hàng (DO) — cùng bộ lọc GET /outbound-orders, không phân trang',
    fileType: XLSX_MIME,
  })
  exportOutboundOrders(
    @Query({ schema: exportOutboundOrdersReqSchema })
    query: ExportOutboundOrdersReq,
  ): Promise<StreamableFile> {
    return this.outboundOrdersService.exportOutboundOrders(query);
  }

  @Get(':outboundOrderId')
  @Permissions('outbound:read')
  @ApiAuth({
    type: OutboundOrderResDto,
    summary: 'Chi tiết phiếu giao hàng (DO)',
  })
  getOutboundOrder(
    @UUIDParam('outboundOrderId') outboundOrderId: string,
  ): Promise<OutboundOrderResDto> {
    return this.outboundOrdersService.getOutboundOrder(outboundOrderId);
  }

  @Get(':outboundOrderId/export-pdf')
  @Permissions('outbound:read')
  @ApiAuth({
    summary: 'Xuất PDF Phiếu giao hàng (BM 09-04)',
    fileType: 'application/pdf',
  })
  exportOutboundOrderPdf(
    @UUIDParam('outboundOrderId') outboundOrderId: string,
  ): Promise<StreamableFile> {
    return this.outboundOrderPdfService.exportOutboundOrderPdf(outboundOrderId);
  }

  @Get(':outboundOrderId/items')
  @Permissions('outbound:read')
  @ApiAuth({
    type: OutboundOrderItemResDto,
    summary: 'Danh sách chi tiết dòng của phiếu giao hàng (DO)',
    isArray: true,
  })
  getOutboundOrderItems(
    @UUIDParam('outboundOrderId') outboundOrderId: string,
  ): Promise<OutboundOrderItemResDto[]> {
    return this.outboundOrdersService.getOutboundOrderItems(outboundOrderId);
  }

  @Post()
  @Permissions('outbound:create')
  @ApiAuth({
    summary:
      'Lập phiếu giao hàng (DO), nhiều dòng — phase 1: luôn DRAFT, chưa duyệt, chưa sinh phiếu xuất kho, chưa đụng tồn kho',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createOutboundOrder(
    @Body({ schema: createOutboundOrderReqSchema })
    body: CreateOutboundOrderReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.outboundOrdersService.createOutboundOrder(body, payload.userId);
  }

  @Patch(':outboundOrderId')
  @Permissions('outbound:update')
  @ApiAuth({
    summary: 'Sửa (BUG-090) — chỉ khi DRAFT, replace-all dòng, kiểm lại E194',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateOutboundOrder(
    @UUIDParam('outboundOrderId') outboundOrderId: string,
    @Body({ schema: updateOutboundOrderReqSchema })
    body: UpdateOutboundOrderReq,
  ): Promise<void> {
    return this.outboundOrdersService.updateOutboundOrder(
      outboundOrderId,
      body,
    );
  }

  @Post(':outboundOrderId/send')
  @Permissions('outbound:update')
  @ApiAuth({
    summary:
      'Gửi duyệt (DRAFT/REJECTED → PENDING_APPROVAL) — chặn nếu còn Job nào chưa qua hết OQC hoặc có dòng vượt SL có thể giao (tồn FG − đã giữ bởi DO khác)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  sendOutboundOrder(
    @UUIDParam('outboundOrderId') outboundOrderId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.outboundOrdersService.sendOutboundOrder(
      outboundOrderId,
      payload.userId,
    );
  }

  @Post(':outboundOrderId/approve')
  @Permissions('outbound:approve')
  @ApiAuth({
    summary:
      'Duyệt (PENDING_APPROVAL → PENDING_DELIVERY) — kiểm lại SL vượt có thể giao (tồn FG − đã giữ bởi DO khác)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  approveOutboundOrder(
    @UUIDParam('outboundOrderId') outboundOrderId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.outboundOrdersService.approveOutboundOrder(
      outboundOrderId,
      payload.userId,
    );
  }

  @Post(':outboundOrderId/reject')
  @Permissions('outbound:approve')
  @ApiAuth({
    summary: 'Từ chối (PENDING_APPROVAL → REJECTED), lý do bắt buộc',
    statusCode: HttpStatus.NO_CONTENT,
  })
  rejectOutboundOrder(
    @UUIDParam('outboundOrderId') outboundOrderId: string,
    @Body({ schema: rejectOutboundOrderReqSchema })
    body: RejectOutboundOrderReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.outboundOrdersService.rejectOutboundOrder(
      outboundOrderId,
      body,
      payload.userId,
    );
  }

  @Patch(':outboundOrderId/invoice')
  @Permissions('outbound:invoice')
  @ApiAuth({
    summary:
      'Nhập/sửa thông tin hóa đơn (số + ngày) — chỉ khi DO đã giao (E320), lưu là tự thành Đã xuất',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateOutboundOrderInvoice(
    @UUIDParam('outboundOrderId') outboundOrderId: string,
    @Body({ schema: updateOutboundOrderInvoiceReqSchema })
    body: UpdateOutboundOrderInvoiceReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.outboundOrdersService.updateOutboundOrderInvoice(
      outboundOrderId,
      body,
      payload.userId,
    );
  }

  @Post(':outboundOrderId/cancel')
  @Permissions('outbound:update')
  @ApiAuth({
    summary:
      'Huỷ (BUG-090) — DRAFT/PENDING_APPROVAL/PENDING_DELIVERY → CANCELLED, giải phóng giữ chỗ thành phẩm',
    statusCode: HttpStatus.NO_CONTENT,
  })
  cancelOutboundOrder(
    @UUIDParam('outboundOrderId') outboundOrderId: string,
  ): Promise<void> {
    return this.outboundOrdersService.cancelOutboundOrder(outboundOrderId);
  }

  @Delete(':outboundOrderId')
  @Permissions('outbound:delete')
  @ApiAuth({
    summary: 'Xoá (BUG-090) — chỉ khi DRAFT',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteOutboundOrder(
    @UUIDParam('outboundOrderId') outboundOrderId: string,
  ): Promise<void> {
    return this.outboundOrdersService.deleteOutboundOrder(outboundOrderId);
  }
}
