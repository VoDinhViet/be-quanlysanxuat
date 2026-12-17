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

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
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
import {
  rejectOutboundOrderReqSchema,
  type RejectOutboundOrderReq,
} from './schemas/reject-outbound-order.req.schema.js';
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
import type { OutboundOrderItemRes } from './schemas/outbound-order-item.res.schema.js';
import type { OutboundOrderStatsRes } from './schemas/outbound-order-stats.res.schema.js';
import type { OutboundOrderRes } from './schemas/outbound-order.res.schema.js';
import type { PageOutboundOrderRes } from './schemas/page-outbound-order.res.schema.js';
import type { PendingDeliveryOutboundOrderRes } from './schemas/pending-delivery-outbound-order.res.schema.js';
import type { UnfulfilledOrderItemRes } from './schemas/unfulfilled-order-item.res.schema.js';

@Controller('outbound-orders')
export class OutboundOrdersController {
  constructor(
    private readonly outboundOrdersService: OutboundOrdersService,
    private readonly outboundOrdersSummaryService: OutboundOrdersSummaryService,
    private readonly outboundOrderPdfService: OutboundOrderPdfService,
  ) {}

  @Get()
  @Permissions('outbound:read')
  @ApiAuth({ summary: 'List phiếu giao hàng (DO)' })
  getOutboundOrders(
    @Query({ schema: getOutboundOrdersReqSchema }) query: GetOutboundOrdersReq,
  ): Promise<OffsetPaginatedDto<PageOutboundOrderRes>> {
    return this.outboundOrdersService.getOutboundOrders(query);
  }

  // Khai trước ':outboundOrderId' để 'stats' không bị bắt nhầm thành id.
  @Get('stats')
  @Permissions('outbound:read')
  @ApiAuth({
    summary:
      'Thống kê DO: tổng số và số DO đã giao chưa xuất hóa đơn — theo bộ lọc GET /outbound-orders trừ trạng thái, không phân trang',
  })
  getOutboundOrderStats(
    @Query({ schema: getOutboundOrderStatsReqSchema })
    query: GetOutboundOrderStatsReq,
  ): Promise<OutboundOrderStatsRes> {
    return this.outboundOrdersService.getOutboundOrderStats(query);
  }

  // Khai trước ':outboundOrderId' để 'pending-delivery' không bị bắt nhầm thành id.
  @Get('pending-delivery')
  @Permissions('outbound:read')
  @ApiAuth({
    summary:
      'Phiếu giao hàng (DO) đang chờ giao, đến hạn trong N ngày tới (kể cả đã quá hạn)',
  })
  getPendingDeliveryOutboundOrders(
    @Query({ schema: getPendingDeliveryOutboundOrdersReqSchema })
    query: GetPendingDeliveryOutboundOrdersReq,
  ): Promise<PendingDeliveryOutboundOrderRes[]> {
    return this.outboundOrdersSummaryService.getPendingDeliveryOutboundOrders(
      query,
    );
  }

  @Get('unfulfilled-order-items')
  @Permissions('outbound:read')
  @ApiAuth({
    summary:
      'Bước "Chọn PO/Job cần giao" — dòng PO còn SL chưa giao của đơn đang sản xuất, lọc theo khách hàng / PO / Job / thành phẩm / còn có thể giao',
  })
  getUnfulfilledOrderItems(
    @Query({ schema: getUnfulfilledOrderItemsReqSchema })
    query: GetUnfulfilledOrderItemsReq,
  ): Promise<OffsetPaginatedDto<UnfulfilledOrderItemRes>> {
    return this.outboundOrdersService.getUnfulfilledOrderItems(query);
  }

  // Khai trước ':outboundOrderId' để 'export' không bị bắt nhầm thành id (như
  // 'unfulfilled-order-items' ở trên).
  @Get('export')
  @Permissions('outbound:read')
  @ApiAuth({
    summary:
      'Xuất Excel danh sách phiếu giao hàng (DO) — cùng bộ lọc GET /outbound-orders, không phân trang',
  })
  exportOutboundOrders(
    @Query({ schema: exportOutboundOrdersReqSchema })
    query: ExportOutboundOrdersReq,
  ): Promise<StreamableFile> {
    return this.outboundOrdersService.exportOutboundOrders(query);
  }

  @Get(':outboundOrderId')
  @Permissions('outbound:read')
  @ApiAuth({ summary: 'Chi tiết phiếu giao hàng (DO)' })
  getOutboundOrder(
    @UUIDParam('outboundOrderId') outboundOrderId: string,
  ): Promise<OutboundOrderRes> {
    return this.outboundOrdersService.getOutboundOrder(outboundOrderId);
  }

  @Get(':outboundOrderId/export-pdf')
  @Permissions('outbound:read')
  @ApiAuth({ summary: 'Xuất PDF Phiếu giao hàng (BM 09-04)' })
  exportOutboundOrderPdf(
    @UUIDParam('outboundOrderId') outboundOrderId: string,
  ): Promise<StreamableFile> {
    return this.outboundOrderPdfService.exportOutboundOrderPdf(outboundOrderId);
  }

  @Get(':outboundOrderId/items')
  @Permissions('outbound:read')
  @ApiAuth({ summary: 'Danh sách chi tiết dòng của phiếu giao hàng (DO)' })
  getOutboundOrderItems(
    @UUIDParam('outboundOrderId') outboundOrderId: string,
  ): Promise<OutboundOrderItemRes[]> {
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
