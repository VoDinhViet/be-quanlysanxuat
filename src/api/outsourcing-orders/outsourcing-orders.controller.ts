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
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { OperationAccessService } from '../operations/operation-access.service.js';
import { CreateOutsourcingOrderReqDto } from './dto/create-outsourcing-order.req.dto.js';
import { CreateStandaloneOutsourcingOrderReqDto } from './dto/create-standalone-outsourcing-order.req.dto.js';
import { GetOutsourceableOperationsReqDto } from './dto/get-outsourceable-operations.req.dto.js';
import { GetOutsourcingOrderSummaryReqDto } from './dto/get-outsourcing-order-summary.req.dto.js';
import { GetOutsourcingOrdersReqDto } from './dto/get-outsourcing-orders.req.dto.js';
import { GetOverdueOutsourcingOrdersReqDto } from './dto/get-overdue-outsourcing-orders.req.dto.js';
import { OutsourceableOperationResDto } from './dto/outsourceable-operation.res.dto.js';
import { OutsourcingOrderItemResDto } from './dto/outsourcing-order-item.res.dto.js';
import { OutsourcingOrderSummaryResDto } from './dto/outsourcing-order-summary.res.dto.js';
import { OutsourcingOrderResDto } from './dto/outsourcing-order.res.dto.js';
import { OverdueOutsourcingOrderResDto } from './dto/overdue-outsourcing-order.res.dto.js';
import { PageOutsourcingOrderResDto } from './dto/page-outsourcing-order.res.dto.js';
import { RejectOutsourcingOrderReqDto } from './dto/reject-outsourcing-order.req.dto.js';
import { OutsourcingOrderPdfService } from './outsourcing-order-pdf.service.js';
import { OutsourcingOrdersSummaryService } from './outsourcing-orders-summary.service.js';
import { OutsourcingOrdersService } from './outsourcing-orders.service.js';

@ApiTags('Outsourcing Orders')
@Controller('outsourcing-orders')
export class OutsourcingOrdersController {
  constructor(
    private readonly outsourcingOrdersService: OutsourcingOrdersService,
    private readonly operationAccess: OperationAccessService,
    private readonly outsourcingOrdersSummaryService: OutsourcingOrdersSummaryService,
    private readonly outsourcingOrderPdfService: OutsourcingOrderPdfService,
  ) {}

  @Get()
  @Permissions('outsourcing:read')
  @ApiAuth({
    type: PageOutsourcingOrderResDto,
    summary: 'List phiếu gửi gia công ngoài (OS-OUT)',
    isPaginated: true,
  })
  getOutsourcingOrders(
    @Query() reqDto: GetOutsourcingOrdersReqDto,
  ): Promise<OffsetPaginatedDto<PageOutsourcingOrderResDto>> {
    return this.outsourcingOrdersService.getOutsourcingOrders(reqDto);
  }

  @Get('outsourceable-operations')
  @Permissions('outsourcing:read')
  @ApiAuth({
    type: OutsourceableOperationResDto,
    summary:
      'Popup "chọn part cần gia công" — công đoạn OUTSOURCE của Job đang IN_PROGRESS, kèm định mức/đã gửi/còn được phép gửi',
    isPaginated: true,
  })
  async getOutsourceableOperations(
    @Query() reqDto: GetOutsourceableOperationsReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<OffsetPaginatedDto<OutsourceableOperationResDto>> {
    // Có `operationId` = đang xem từ màn "Thực hiện sản xuất" → chỉ công đoạn được phân công.
    if (reqDto.operationId) {
      await this.operationAccess.assertCanAccess(payload, reqDto.operationId);
    }

    return this.outsourcingOrdersService.getOutsourceableOperations(reqDto);
  }

  // Khai trước ':outsourcingOrderId' để 'summary' và 'overdue' không bị bắt nhầm thành id.
  @Get('summary')
  @Permissions('outsourcing:read')
  @ApiAuth({
    type: OutsourcingOrderSummaryResDto,
    isArray: true,
    summary: 'Outsourcing order (OS-OUT) counts grouped by status or supplier',
  })
  getOutsourcingOrderSummary(
    @Query() reqDto: GetOutsourcingOrderSummaryReqDto,
  ): Promise<OutsourcingOrderSummaryResDto[]> {
    return this.outsourcingOrdersSummaryService.getOrderSummary(reqDto);
  }

  @Get('overdue')
  @Permissions('outsourcing:read')
  @ApiAuth({
    type: OverdueOutsourcingOrderResDto,
    isArray: true,
    summary:
      'Outsourcing orders (OS-OUT) still waiting for goods back past the expected return date',
  })
  getOverdueOutsourcingOrders(
    @Query() reqDto: GetOverdueOutsourcingOrdersReqDto,
  ): Promise<OverdueOutsourcingOrderResDto[]> {
    return this.outsourcingOrdersSummaryService.getOverdueOrders(reqDto);
  }

  @Get(':outsourcingOrderId')
  @Permissions('outsourcing:read')
  @ApiAuth({
    type: OutsourcingOrderResDto,
    summary: 'Chi tiết phiếu gửi gia công ngoài (OS-OUT)',
  })
  getOutsourcingOrder(
    @UUIDParam('outsourcingOrderId') outsourcingOrderId: string,
  ): Promise<OutsourcingOrderResDto> {
    return this.outsourcingOrdersService.getOutsourcingOrder(
      outsourcingOrderId,
    );
  }

  @Get(':outsourcingOrderId/items')
  @Permissions('outsourcing:read')
  @ApiAuth({
    type: OutsourcingOrderItemResDto,
    summary: 'Danh sách chi tiết dòng của phiếu gửi gia công ngoài (OS-OUT)',
    isArray: true,
  })
  getOrderItems(
    @UUIDParam('outsourcingOrderId') outsourcingOrderId: string,
  ): Promise<OutsourcingOrderItemResDto[]> {
    return this.outsourcingOrdersService.getOrderItems(outsourcingOrderId);
  }

  @Get(':outsourcingOrderId/export-pdf')
  @Permissions('outsourcing:read')
  @ApiAuth({
    summary: 'Xuất PDF Phiếu xuất gia công ngoài (BM 09-06)',
    fileType: 'application/pdf',
  })
  exportOutsourcingOrderPdf(
    @UUIDParam('outsourcingOrderId') outsourcingOrderId: string,
  ): Promise<StreamableFile> {
    return this.outsourcingOrderPdfService.exportOutsourcingOrderPdf(
      outsourcingOrderId,
    );
  }

  @Post()
  @Permissions('outsourcing:create')
  @ApiAuth({
    summary:
      'Lập phiếu gửi gia công ngoài (OS-OUT) ở trạng thái nháp, nhiều dòng — không đụng tồn kho (mặt hàng gửi là node COMPONENT của Job, không phải item)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createOutsourcingOrder(
    @Body() reqDto: CreateOutsourcingOrderReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.outsourcingOrdersService.createOutsourcingOrder(
      reqDto,
      payload.userId,
    );
  }

  @Post('standalone')
  @Permissions('outsourcing:create')
  @ApiAuth({
    summary:
      'Lập phiếu gửi gia công ngoài thủ công (không gắn Job) ở trạng thái nháp',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createStandaloneOutsourcingOrder(
    @Body() reqDto: CreateStandaloneOutsourcingOrderReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.outsourcingOrdersService.createStandaloneOutsourcingOrder(
      reqDto,
      payload.userId,
    );
  }

  @Patch(':outsourcingOrderId/standalone')
  @Permissions('outsourcing:update')
  @ApiAuth({
    summary: 'Sửa phiếu thủ công đang nháp hoặc bị từ chối',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateStandaloneOutsourcingOrder(
    @UUIDParam('outsourcingOrderId') outsourcingOrderId: string,
    @Body() reqDto: CreateStandaloneOutsourcingOrderReqDto,
  ): Promise<void> {
    return this.outsourcingOrdersService.updateStandaloneOutsourcingOrder(
      outsourcingOrderId,
      reqDto,
    );
  }

  @Patch(':outsourcingOrderId')
  @Permissions('outsourcing:update')
  @ApiAuth({
    summary: 'Sửa phiếu gửi gia công ngoài đang nháp hoặc bị từ chối',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateOutsourcingOrder(
    @UUIDParam('outsourcingOrderId') outsourcingOrderId: string,
    @Body() reqDto: CreateOutsourcingOrderReqDto,
  ): Promise<void> {
    return this.outsourcingOrdersService.updateOutsourcingOrder(
      outsourcingOrderId,
      reqDto,
    );
  }

  @Post(':outsourcingOrderId/submit')
  @Permissions('outsourcing:update')
  @ApiAuth({
    summary: 'Gửi duyệt phiếu gia công ngoài (nháp/bị từ chối → chờ duyệt)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  submitOutsourcingOrder(
    @UUIDParam('outsourcingOrderId') outsourcingOrderId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.outsourcingOrdersService.submitOutsourcingOrder(
      outsourcingOrderId,
      payload.userId,
    );
  }

  @Post(':outsourcingOrderId/approve')
  @Permissions('outsourcing:approve')
  @ApiAuth({
    summary: 'Duyệt phiếu gia công ngoài (chờ duyệt → đã duyệt)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  approveOutsourcingOrder(
    @UUIDParam('outsourcingOrderId') outsourcingOrderId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.outsourcingOrdersService.approveOutsourcingOrder(
      outsourcingOrderId,
      payload.userId,
    );
  }

  @Post(':outsourcingOrderId/reject')
  @Permissions('outsourcing:approve')
  @ApiAuth({
    summary:
      'Từ chối phiếu gia công ngoài, bắt buộc lý do (chờ duyệt → bị từ chối)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  rejectOutsourcingOrder(
    @UUIDParam('outsourcingOrderId') outsourcingOrderId: string,
    @Body() reqDto: RejectOutsourcingOrderReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.outsourcingOrdersService.rejectOutsourcingOrder(
      outsourcingOrderId,
      reqDto,
      payload.userId,
    );
  }

  @Post(':outsourcingOrderId/confirm-send')
  @Permissions('outsourcing:update')
  @ApiAuth({
    summary:
      'Xác nhận xuất gia công ngoài (đã duyệt → đã gửi): từ đây mới nhập hàng về được',
    statusCode: HttpStatus.NO_CONTENT,
  })
  confirmSendOutsourcingOrder(
    @UUIDParam('outsourcingOrderId') outsourcingOrderId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.outsourcingOrdersService.confirmSendOutsourcingOrder(
      outsourcingOrderId,
      payload.userId,
    );
  }

  @Post(':outsourcingOrderId/cancel')
  @Permissions('outsourcing:update')
  @ApiAuth({
    summary: 'Huỷ phiếu gửi gia công ngoài — chặn nếu còn OS-IN chưa huỷ',
    statusCode: HttpStatus.NO_CONTENT,
  })
  cancelOutsourcingOrder(
    @UUIDParam('outsourcingOrderId') outsourcingOrderId: string,
  ): Promise<void> {
    return this.outsourcingOrdersService.cancelOutsourcingOrder(
      outsourcingOrderId,
    );
  }
}
