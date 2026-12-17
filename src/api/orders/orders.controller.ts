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

import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { XLSX_MIME } from '../../common/utils/excel.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import {
  createOrderReqSchema,
  type CreateOrderReq,
} from './schemas/create-order.req.schema.js';
import {
  exportOrdersReqSchema,
  type ExportOrdersReq,
} from './schemas/export-orders.req.schema.js';
import {
  getOrderProgressReqSchema,
  type GetOrderProgressReq,
} from './schemas/get-order-progress.req.schema.js';
import {
  getOrderTopValueReqSchema,
  type GetOrderTopValueReq,
} from './schemas/get-order-top-value.req.schema.js';
import {
  getOrderValueSummaryReqSchema,
  type GetOrderValueSummaryReq,
} from './schemas/get-order-value-summary.req.schema.js';
import {
  getOrdersReqSchema,
  type GetOrdersReq,
} from './schemas/get-orders.req.schema.js';
import {
  getOverdueOrdersReqSchema,
  type GetOverdueOrdersReq,
} from './schemas/get-overdue-orders.req.schema.js';
import { OrderItemResDto } from './dto/order-item.res.dto.js';
import { OrderProgressResDto } from './dto/order-progress.res.dto.js';
import { OrderResDto } from './dto/order.res.dto.js';
import { OrderStatsResDto } from './dto/order-stats.res.dto.js';
import { OrderTopValueResDto } from './dto/order-top-value.res.dto.js';
import { OrderValueSummaryResDto } from './dto/order-value-summary.res.dto.js';
import { OverdueOrderResDto } from './dto/overdue-order.res.dto.js';
import { PageOrderResDto } from './dto/page-order.res.dto.js';
import {
  completeOrderReqSchema,
  type CompleteOrderReq,
} from './schemas/complete-order.req.schema.js';
import {
  rejectOrderReqSchema,
  type RejectOrderReq,
} from './schemas/reject-order.req.schema.js';
import {
  updateOrderBuyerPoReqSchema,
  type UpdateOrderBuyerPoReq,
} from './schemas/update-order-buyer-po.req.schema.js';
import {
  updateOrderReqSchema,
  type UpdateOrderReq,
} from './schemas/update-order.req.schema.js';
import { OrdersSummaryService } from './orders-summary.service.js';
import { OrdersService } from './orders.service.js';

@ApiTags('Orders')
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly ordersSummaryService: OrdersSummaryService,
  ) {}

  @Get()
  @Permissions('orders:read')
  @ApiAuth({
    type: PageOrderResDto,
    summary: 'List orders',
    isPaginated: true,
  })
  getOrders(
    @Query({ schema: getOrdersReqSchema }) query: GetOrdersReq,
  ): Promise<OffsetPaginatedDto<PageOrderResDto>> {
    return this.ordersService.getOrders(query);
  }

  // Declared before ':orderId' so "stats" isn't captured as a UUID path param.
  @Get('stats')
  @Permissions('orders:read')
  @ApiAuth({
    type: OrderStatsResDto,
    summary:
      'Get order dashboard stats (totals, month/week trends, delivered/in-progress/overdue/completed)',
  })
  getOrderStats(): Promise<OrderStatsResDto> {
    return this.ordersService.getOrderStats();
  }

  // Khai trước ':orderId' để 'value-summary', 'top-value', 'overdue' và 'progress' không bị bắt nhầm
  // thành id.
  @Get('value-summary')
  @Permissions('orders:read')
  @ApiAuth({
    type: OrderValueSummaryResDto,
    summary:
      'Order value and count grouped by month, partner, status or salesperson',
    isArray: true,
  })
  getOrderValueSummary(
    @Query({ schema: getOrderValueSummaryReqSchema })
    query: GetOrderValueSummaryReq,
  ): Promise<OrderValueSummaryResDto[]> {
    return this.ordersSummaryService.getOrderValueSummary(query);
  }

  @Get('top-value')
  @Permissions('orders:read')
  @ApiAuth({
    type: OrderTopValueResDto,
    summary: 'Largest single orders by total value',
    isArray: true,
  })
  getOrderTopValue(
    @Query({ schema: getOrderTopValueReqSchema }) query: GetOrderTopValueReq,
  ): Promise<OrderTopValueResDto[]> {
    return this.ordersSummaryService.getOrderTopValue(query);
  }

  @Get('overdue')
  @Permissions('orders:read')
  @ApiAuth({
    type: OverdueOrderResDto,
    summary: 'Orders past their due date (or due within the next N days)',
    isArray: true,
  })
  getOverdueOrders(
    @Query({ schema: getOverdueOrdersReqSchema }) query: GetOverdueOrdersReq,
  ): Promise<OverdueOrderResDto[]> {
    return this.ordersSummaryService.getOverdueOrders(query);
  }

  @Get('progress')
  @Permissions('orders:read')
  @ApiAuth({
    type: OrderProgressResDto,
    summary: 'Production progress per order: completed jobs over total jobs',
    isArray: true,
  })
  getOrderProgress(
    @Query({ schema: getOrderProgressReqSchema }) query: GetOrderProgressReq,
  ): Promise<OrderProgressResDto[]> {
    return this.ordersSummaryService.getOrderProgress(query);
  }

  @Get('export-excel')
  @Permissions('orders:read')
  @ApiAuth({
    summary:
      'Xuất Excel danh sách đơn hàng: theo `orderIds` đã chọn, hoặc theo bộ lọc khi bỏ trống `orderIds` (tối đa 10.000 dòng hàng, quá thì E330)',
    fileType: XLSX_MIME,
  })
  exportOrdersExcel(
    @Query({ schema: exportOrdersReqSchema }) query: ExportOrdersReq,
  ): Promise<StreamableFile> {
    return this.ordersService.exportOrdersExcel(query);
  }

  @Get('export')
  @Permissions('orders:read')
  @ApiAuth({
    summary: 'Xuất Excel danh sách đơn hàng đã chọn (alias)',
    fileType: XLSX_MIME,
  })
  exportOrders(
    @Query({ schema: exportOrdersReqSchema }) query: ExportOrdersReq,
  ): Promise<StreamableFile> {
    return this.ordersService.exportOrdersExcel(query);
  }

  // Khai trước ':orderId' để không bị nuốt thành param đó.
  @Get('export-summary-pdf')
  @Permissions('orders:read')
  @ApiAuth({
    summary:
      'Xuất PDF danh sách tổng hợp đơn hàng bán: theo `orderIds` đã chọn, hoặc theo bộ lọc khi bỏ trống `orderIds` (tối đa 1.000 đơn, quá thì E330)',
    fileType: 'application/pdf',
  })
  exportOrdersSummaryPdf(
    @Query({ schema: exportOrdersReqSchema })
    query: ExportOrdersReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<StreamableFile> {
    return this.ordersService.exportOrdersSummaryPdf(query, payload.userId);
  }

  @Get(':orderId')
  @Permissions('orders:read')
  @ApiAuth({
    type: OrderResDto,
    summary: 'Get order detail',
  })
  getOrder(@UUIDParam('orderId') orderId: string): Promise<OrderResDto> {
    return this.ordersService.getOrder(orderId);
  }

  @Get(':orderId/export-pdf')
  @Permissions('orders:read')
  @ApiAuth({
    summary: 'Xuất PDF chi tiết đơn hàng bán',
    fileType: 'application/pdf',
  })
  exportOrderPdf(
    @UUIDParam('orderId') orderId: string,
  ): Promise<StreamableFile> {
    return this.ordersService.exportOrderPdf(orderId);
  }

  @Get(':orderId/items')
  @Permissions('orders:read')
  @ApiAuth({
    type: OrderItemResDto,
    summary: 'Danh sách dòng sản phẩm của đơn hàng',
    isArray: true,
  })
  getOrderItems(
    @UUIDParam('orderId') orderId: string,
  ): Promise<OrderItemResDto[]> {
    return this.ordersService.getOrderItems(orderId);
  }

  @Post()
  @Permissions('orders:create')
  @ApiAuth({
    type: OrderResDto,
    summary: 'Create order',
    statusCode: HttpStatus.CREATED,
  })
  createOrder(
    @Body({ schema: createOrderReqSchema }) body: CreateOrderReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<OrderResDto> {
    return this.ordersService.createOrder(body, payload.userId);
  }

  @Patch(':orderId')
  @Permissions('orders:update')
  @ApiAuth({
    summary:
      'Update order (blocked once status is COMPLETED, CANCELLED, or PENDING_CONFIRMATION) — editing a REJECTED order without sending `status` reverts it to DRAFT',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateOrder(
    @UUIDParam('orderId') orderId: string,
    @Body({ schema: updateOrderReqSchema }) body: UpdateOrderReq,
  ): Promise<void> {
    return this.ordersService.updateOrder(orderId, body);
  }

  @Patch(':orderId/buyer-po')
  @Permissions('orders:update')
  @ApiAuth({
    summary:
      'Set the buyer PO number — only `buyerPoNo` is written, so it also works on an approved order (blocked once COMPLETED, CANCELLED, or PENDING_CONFIRMATION)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateOrderBuyerPo(
    @UUIDParam('orderId') orderId: string,
    @Body({ schema: updateOrderBuyerPoReqSchema }) body: UpdateOrderBuyerPoReq,
  ): Promise<void> {
    return this.ordersService.updateOrderBuyerPo(orderId, body);
  }

  @Post(':orderId/approve')
  @Permissions('orders:approve')
  @ApiAuth({
    summary:
      'Approve an order (director-level) — PENDING_CONFIRMATION → AWAITING_PRODUCTION',
    statusCode: HttpStatus.NO_CONTENT,
  })
  approveOrder(
    @UUIDParam('orderId') orderId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.ordersService.approveOrder(orderId, payload.userId);
  }

  @Post(':orderId/reject')
  @Permissions('orders:approve')
  @ApiAuth({
    summary:
      'Reject an order (director-level) — PENDING_CONFIRMATION → REJECTED, reason required',
    statusCode: HttpStatus.NO_CONTENT,
  })
  rejectOrder(
    @UUIDParam('orderId') orderId: string,
    @Body({ schema: rejectOrderReqSchema }) body: RejectOrderReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.ordersService.rejectOrder(orderId, body, payload.userId);
  }

  @Post(':orderId/complete')
  @Permissions('orders:update')
  @ApiAuth({
    summary:
      'Hoàn thành đơn bằng tay khi không giao đủ số lượng — IN_PROGRESS → COMPLETED, bắt buộc lý do',
    statusCode: HttpStatus.NO_CONTENT,
  })
  completeOrder(
    @UUIDParam('orderId') orderId: string,
    @Body({ schema: completeOrderReqSchema }) body: CompleteOrderReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.ordersService.completeOrder(orderId, body, payload.userId);
  }

  @Delete(':orderId')
  @Permissions('orders:delete')
  @ApiAuth({
    summary: 'Delete an order — only while DRAFT or REJECTED',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteOrder(@UUIDParam('orderId') orderId: string): Promise<void> {
    return this.ordersService.deleteOrder(orderId);
  }
}
