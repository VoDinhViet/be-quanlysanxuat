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

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import {
  exportProductionOrdersReqSchema,
  type ExportProductionOrdersReq,
} from './schemas/export-production-orders.req.schema.js';
import {
  getOpenProductionOrdersReqSchema,
  type GetOpenProductionOrdersReq,
} from './schemas/get-open-production-orders.req.schema.js';
import {
  getProductionOrderLogsReqSchema,
  type GetProductionOrderLogsReq,
} from './schemas/get-production-order-logs.req.schema.js';
import {
  getProductionOrderStatusStatsReqSchema,
  type GetProductionOrderStatusStatsReq,
} from './schemas/get-production-order-status-stats.req.schema.js';
import {
  getProductionOrdersReqSchema,
  type GetProductionOrdersReq,
} from './schemas/get-production-orders.req.schema.js';
import {
  updateProductionOrderNgAllowanceReqSchema,
  type UpdateProductionOrderNgAllowanceReq,
} from './schemas/update-production-order-ng-allowance.req.schema.js';
import {
  updateProductionOrderNoteReqSchema,
  type UpdateProductionOrderNoteReq,
} from './schemas/update-production-order-note.req.schema.js';
import {
  updateProductionOrderSignedFileReqSchema,
  type UpdateProductionOrderSignedFileReq,
} from './schemas/update-production-order-signed-file.req.schema.js';
import {
  updateProductionOrderReqSchema,
  type UpdateProductionOrderReq,
} from './schemas/update-production-order.req.schema.js';
import { ProductionOrdersSummaryService } from './production-orders-summary.service.js';
import { ProductionOrdersService } from './production-orders.service.js';
import type { OpenProductionOrderRes } from './schemas/open-production-order.res.schema.js';
import type { ProductionOrderDetailRes } from './schemas/production-order-detail.res.schema.js';
import type { ProductionOrderLogRes } from './schemas/production-order-log.res.schema.js';
import type { ProductionOrderStatusStatRes } from './schemas/production-order-status-stat.res.schema.js';
import type { ProductionOrderRes } from './schemas/production-order.res.schema.js';

@Controller('production-orders')
export class ProductionOrdersController {
  constructor(
    private readonly productionOrdersService: ProductionOrdersService,
    private readonly productionOrdersSummaryService: ProductionOrdersSummaryService,
  ) {}

  @Get()
  @Permissions('production:read')
  @ApiAuth({ summary: 'List LSX main screen rows — one per approved order' })
  getProductionOrders(
    @Query({ schema: getProductionOrdersReqSchema })
    query: GetProductionOrdersReq,
  ): Promise<OffsetPaginatedDto<ProductionOrderRes>> {
    return this.productionOrdersService.getProductionOrders(query);
  }

  // Khai trước ':productionOrdersId' để 'export' không bị bắt nhầm thành id.
  @Get('export')
  @Permissions('production:read')
  @ApiAuth({
    summary:
      'Xuất Excel danh sách lệnh sản xuất (LSX) — cùng bộ lọc GET /production-orders, không phân trang',
  })
  exportProductionOrders(
    @Query({ schema: exportProductionOrdersReqSchema })
    query: ExportProductionOrdersReq,
  ): Promise<StreamableFile> {
    return this.productionOrdersService.exportProductionOrders(query);
  }

  // Khai trước ':productionOrdersId' để 'open' và 'status-stats' không bị bắt nhầm thành id.
  @Get('open')
  @Permissions('production:read')
  @ApiAuth({
    summary:
      'Production orders (LSX) not yet COMPLETED, with their sales order code',
  })
  getOpenProductionOrders(
    @Query({ schema: getOpenProductionOrdersReqSchema })
    query: GetOpenProductionOrdersReq,
  ): Promise<OpenProductionOrderRes[]> {
    return this.productionOrdersSummaryService.getOpenProductionOrders(query);
  }

  @Get('status-stats')
  @Permissions('production:read')
  @ApiAuth({
    summary:
      'Production order (LSX) counts by status over a creation date range',
  })
  getProductionOrderStatusStats(
    @Query({ schema: getProductionOrderStatusStatsReqSchema })
    query: GetProductionOrderStatusStatsReq,
  ): Promise<ProductionOrderStatusStatRes[]> {
    return this.productionOrdersSummaryService.getProductionOrderStatusStats(
      query,
    );
  }

  @Get(':productionOrdersId')
  @Permissions('production:read')
  @ApiAuth({
    summary: 'Get production order detail — snapshot ghi lúc duyệt PO',
  })
  getProductionOrdersById(
    @UUIDParam('productionOrdersId') productionOrdersId: string,
  ): Promise<ProductionOrderDetailRes> {
    return this.productionOrdersService.getProductionOrdersById(
      productionOrdersId,
    );
  }

  @Patch(':productionOrdersId')
  @Permissions('production:update')
  @ApiAuth({
    summary:
      'Update production quantity per line (manual input) — only while LSX is PENDING',
  })
  updateProductionOrder(
    @UUIDParam('productionOrdersId') productionOrdersId: string,
    @Body({ schema: updateProductionOrderReqSchema })
    body: UpdateProductionOrderReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<ProductionOrderDetailRes> {
    return this.productionOrdersService.updateProductionOrder(
      productionOrdersId,
      body,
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
    @Body({ schema: updateProductionOrderNoteReqSchema })
    body: UpdateProductionOrderNoteReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.productionOrdersService.updateProductionOrderNote(
      productionOrdersId,
      body,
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
    @Body({ schema: updateProductionOrderNgAllowanceReqSchema })
    body: UpdateProductionOrderNgAllowanceReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.productionOrdersService.updateProductionOrderNgAllowance(
      productionOrdersId,
      body,
      payload.userId,
    );
  }

  @Patch(':productionOrdersId/signed-file')
  @Permissions('production:update')
  @ApiAuth({
    summary: 'Update file LSX đã ký (scan/PDF) — cho phép ở mọi trạng thái',
  })
  updateProductionOrderSignedFile(
    @UUIDParam('productionOrdersId') productionOrdersId: string,
    @Body({ schema: updateProductionOrderSignedFileReqSchema })
    body: UpdateProductionOrderSignedFileReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<ProductionOrderDetailRes> {
    return this.productionOrdersService.updateProductionOrderSignedFile(
      productionOrdersId,
      body,
      payload.userId,
    );
  }

  @Get(':productionOrdersId/logs')
  @Permissions('production:read')
  @ApiAuth({
    summary: 'Get LSX action log — thời gian, người thực hiện, nội dung',
  })
  getProductionOrderLogs(
    @UUIDParam('productionOrdersId') productionOrdersId: string,
    @Query({ schema: getProductionOrderLogsReqSchema })
    query: GetProductionOrderLogsReq,
  ): Promise<OffsetPaginatedDto<ProductionOrderLogRes>> {
    return this.productionOrdersService.getProductionOrderLogs(
      productionOrdersId,
      query,
    );
  }

  @Post(':productionOrdersId/approve')
  @Permissions('production:approve')
  @ApiAuth({
    summary: 'Approve LSX — PENDING → APPROVED, đẩy PO gốc sang IN_PROGRESS',
  })
  approveProductionOrder(
    @UUIDParam('productionOrdersId') productionOrdersId: string,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<ProductionOrderDetailRes> {
    return this.productionOrdersService.approveProductionOrder(
      productionOrdersId,
      payload.userId,
    );
  }
}
