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
import { ExportProductionOrdersReqDto } from './dto/export-production-orders.req.dto.js';
import { GetOpenProductionOrdersReqDto } from './dto/get-open-production-orders.req.dto.js';
import { GetProductionOrderLogsReqDto } from './dto/get-production-order-logs.req.dto.js';
import { GetProductionOrderStatusStatsReqDto } from './dto/get-production-order-status-stats.req.dto.js';
import { GetProductionOrdersReqDto } from './dto/get-production-orders.req.dto.js';
import { OpenProductionOrderResDto } from './dto/open-production-order.res.dto.js';
import { ProductionOrderDetailResDto } from './dto/production-order-detail.res.dto.js';
import { ProductionOrderLogResDto } from './dto/production-order-log.res.dto.js';
import { ProductionOrderStatusStatResDto } from './dto/production-order-status-stat.res.dto.js';
import { ProductionOrderResDto } from './dto/production-order.res.dto.js';
import { UpdateProductionOrderNgAllowanceReqDto } from './dto/update-production-order-ng-allowance.req.dto.js';
import { UpdateProductionOrderNoteReqDto } from './dto/update-production-order-note.req.dto.js';
import { UpdateProductionOrderSignedFileReqDto } from './dto/update-production-order-signed-file.req.dto.js';
import { UpdateProductionOrderReqDto } from './dto/update-production-order.req.dto.js';
import { ProductionOrdersSummaryService } from './production-orders-summary.service.js';
import { ProductionOrdersService } from './production-orders.service.js';

@ApiTags('Production Orders')
@Controller('production-orders')
export class ProductionOrdersController {
  constructor(
    private readonly productionOrdersService: ProductionOrdersService,
    private readonly productionOrdersSummaryService: ProductionOrdersSummaryService,
  ) {}

  @Get()
  @Permissions('production:read')
  @ApiAuth({
    type: ProductionOrderResDto,
    summary: 'List LSX main screen rows — one per approved order',
    isPaginated: true,
  })
  getProductionOrders(
    @Query() reqDto: GetProductionOrdersReqDto,
  ): Promise<OffsetPaginatedDto<ProductionOrderResDto>> {
    return this.productionOrdersService.getProductionOrders(reqDto);
  }

  // Khai trước ':productionOrdersId' để 'export' không bị bắt nhầm thành id.
  @Get('export')
  @Permissions('production:read')
  @ApiAuth({
    summary:
      'Xuất Excel danh sách lệnh sản xuất (LSX) — cùng bộ lọc GET /production-orders, không phân trang',
    fileType: XLSX_MIME,
  })
  exportProductionOrders(
    @Query() reqDto: ExportProductionOrdersReqDto,
  ): Promise<StreamableFile> {
    return this.productionOrdersService.exportProductionOrders(reqDto);
  }

  // Khai trước ':productionOrdersId' để 'open' và 'status-stats' không bị bắt nhầm thành id.
  @Get('open')
  @Permissions('production:read')
  @ApiAuth({
    type: OpenProductionOrderResDto,
    isArray: true,
    summary:
      'Production orders (LSX) not yet COMPLETED, with their sales order code',
  })
  getOpenProductionOrders(
    @Query() reqDto: GetOpenProductionOrdersReqDto,
  ): Promise<OpenProductionOrderResDto[]> {
    return this.productionOrdersSummaryService.getOpenProductionOrders(reqDto);
  }

  @Get('status-stats')
  @Permissions('production:read')
  @ApiAuth({
    type: ProductionOrderStatusStatResDto,
    isArray: true,
    summary:
      'Production order (LSX) counts by status over a creation date range',
  })
  getProductionOrderStatusStats(
    @Query() reqDto: GetProductionOrderStatusStatsReqDto,
  ): Promise<ProductionOrderStatusStatResDto[]> {
    return this.productionOrdersSummaryService.getProductionOrderStatusStats(
      reqDto,
    );
  }

  @Get(':productionOrdersId')
  @Permissions('production:read')
  @ApiAuth({
    type: ProductionOrderDetailResDto,
    summary: 'Get production order detail — snapshot ghi lúc duyệt PO',
  })
  getProductionOrdersById(
    @UUIDParam('productionOrdersId') productionOrdersId: string,
  ): Promise<ProductionOrderDetailResDto> {
    return this.productionOrdersService.getProductionOrdersById(
      productionOrdersId,
    );
  }

  @Patch(':productionOrdersId')
  @Permissions('production:update')
  @ApiAuth({
    type: ProductionOrderDetailResDto,
    summary:
      'Update production quantity per line (manual input) — only while LSX is PENDING',
  })
  updateProductionOrder(
    @UUIDParam('productionOrdersId') productionOrdersId: string,
    @Body() reqDto: UpdateProductionOrderReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<ProductionOrderDetailResDto> {
    return this.productionOrdersService.updateProductionOrder(
      productionOrdersId,
      reqDto,
      payload.userId,
    );
  }

  @Patch(':productionOrdersId/note')
  @Permissions('production:update')
  @ApiAuth({
    summary: 'Update ghi chú riêng của LSX — sửa được ở mọi trạng thái',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateProductionOrderNote(
    @UUIDParam('productionOrdersId') productionOrdersId: string,
    @Body() reqDto: UpdateProductionOrderNoteReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.productionOrdersService.updateProductionOrderNote(
      productionOrdersId,
      reqDto,
      payload.userId,
    );
  }

  @Patch(':productionOrdersId/ng-allowance')
  @Permissions('production:update')
  @ApiAuth({
    summary:
      'Đặt mức NG cho phép của LSX (% hoặc SL, áp từng công đoạn của mỗi JOB) — sửa được khi LSX chưa Hoàn thành; vượt mức chỉ cảnh báo',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateProductionOrderNgAllowance(
    @UUIDParam('productionOrdersId') productionOrdersId: string,
    @Body() reqDto: UpdateProductionOrderNgAllowanceReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.productionOrdersService.updateProductionOrderNgAllowance(
      productionOrdersId,
      reqDto,
      payload.userId,
    );
  }

  @Patch(':productionOrdersId/signed-file')
  @Permissions('production:update')
  @ApiAuth({
    type: ProductionOrderDetailResDto,
    summary: 'Update file LSX đã ký (scan/PDF) — cho phép ở mọi trạng thái',
  })
  updateProductionOrderSignedFile(
    @UUIDParam('productionOrdersId') productionOrdersId: string,
    @Body() reqDto: UpdateProductionOrderSignedFileReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<ProductionOrderDetailResDto> {
    return this.productionOrdersService.updateProductionOrderSignedFile(
      productionOrdersId,
      reqDto,
      payload.userId,
    );
  }

  @Get(':productionOrdersId/logs')
  @Permissions('production:read')
  @ApiAuth({
    type: ProductionOrderLogResDto,
    summary: 'Get LSX action log — thời gian, người thực hiện, nội dung',
    isPaginated: true,
  })
  getProductionOrderLogs(
    @UUIDParam('productionOrdersId') productionOrdersId: string,
    @Query() reqDto: GetProductionOrderLogsReqDto,
  ): Promise<OffsetPaginatedDto<ProductionOrderLogResDto>> {
    return this.productionOrdersService.getProductionOrderLogs(
      productionOrdersId,
      reqDto,
    );
  }

  @Post(':productionOrdersId/approve')
  @Permissions('production:approve')
  @ApiAuth({
    type: ProductionOrderDetailResDto,
    summary: 'Approve LSX — PENDING → APPROVED, đẩy PO gốc sang IN_PROGRESS',
  })
  approveProductionOrder(
    @UUIDParam('productionOrdersId') productionOrdersId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<ProductionOrderDetailResDto> {
    return this.productionOrdersService.approveProductionOrder(
      productionOrdersId,
      payload.userId,
    );
  }
}
