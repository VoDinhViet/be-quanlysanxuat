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
  getSupplierReturnSummaryReqSchema,
  type GetSupplierReturnSummaryReq,
} from './schemas/get-supplier-return-summary.req.schema.js';
import {
  getSupplierReturnsReqSchema,
  type GetSupplierReturnsReq,
} from './schemas/get-supplier-returns.req.schema.js';
import {
  postSupplierReturnReqSchema,
  type PostSupplierReturnReq,
} from './schemas/post-supplier-return.req.schema.js';
import {
  updateSupplierReturnReqSchema,
  type UpdateSupplierReturnReq,
} from './schemas/update-supplier-return.req.schema.js';
import { SupplierReturnPdfService } from './supplier-return-pdf.service.js';
import { SupplierReturnsService } from './supplier-returns.service.js';
import { SupplierReturnsSummaryService } from './supplier-returns-summary.service.js';
import type { PageSupplierReturnRes } from './schemas/page-supplier-return.res.schema.js';
import type { SupplierReturnSummaryRes } from './schemas/supplier-return-summary.res.schema.js';
import type { SupplierReturnRes } from './schemas/supplier-return.res.schema.js';

@Controller('supplier-returns')
export class SupplierReturnsController {
  constructor(
    private readonly supplierReturnsService: SupplierReturnsService,
    private readonly supplierReturnsSummaryService: SupplierReturnsSummaryService,
    private readonly supplierReturnPdfService: SupplierReturnPdfService,
  ) {}

  @Get()
  @Permissions('inventory:read')
  @ApiAuth({ summary: 'List phiếu trả NCC' })
  getSupplierReturns(
    @Query({ schema: getSupplierReturnsReqSchema })
    query: GetSupplierReturnsReq,
  ): Promise<OffsetPaginatedDto<PageSupplierReturnRes>> {
    return this.supplierReturnsService.getSupplierReturns(query);
  }

  // Khai trước ':supplierReturnId' để 'summary' không bị bắt nhầm thành id.
  @Get('summary')
  @Permissions('inventory:read')
  @ApiAuth({
    summary:
      'Supplier return count and quantity grouped by status or by supplier, optionally within a return date range',
  })
  getSupplierReturnSummary(
    @Query({ schema: getSupplierReturnSummaryReqSchema })
    query: GetSupplierReturnSummaryReq,
  ): Promise<SupplierReturnSummaryRes[]> {
    return this.supplierReturnsSummaryService.getSummary(query);
  }

  @Get(':supplierReturnId')
  @Permissions('inventory:read')
  @ApiAuth({ summary: 'Get supplier return detail' })
  getSupplierReturn(
    @UUIDParam('supplierReturnId') supplierReturnId: string,
  ): Promise<SupplierReturnRes> {
    return this.supplierReturnsService.getSupplierReturn(supplierReturnId);
  }

  @Get(':supplierReturnId/export-pdf')
  @Permissions('inventory:read')
  @ApiAuth({ summary: 'Xuất PDF Phiếu xuất trả nhà cung cấp (BM 09-08)' })
  exportSupplierReturnPdf(
    @UUIDParam('supplierReturnId') supplierReturnId: string,
  ): Promise<StreamableFile> {
    return this.supplierReturnPdfService.exportSupplierReturnPdf(
      supplierReturnId,
    );
  }

  @Patch(':supplierReturnId')
  @Permissions('inventory:update')
  @ApiAuth({
    summary:
      'Cập nhật lý do trả hàng / ghi chú của phiếu trả NCC (chỉ khi DRAFT)',
  })
  updateSupplierReturn(
    @UUIDParam('supplierReturnId') supplierReturnId: string,
    @Body({ schema: updateSupplierReturnReqSchema })
    body: UpdateSupplierReturnReq,
  ): Promise<SupplierReturnRes> {
    return this.supplierReturnsService.updateSupplierReturn(
      supplierReturnId,
      body,
    );
  }

  @Post(':supplierReturnId/post')
  @Permissions('inventory:update')
  @ApiAuth({
    summary:
      'Xác nhận xuất trả NCC (DRAFT → POSTED) — trừ tồn (nếu phiếu nhập gốc đã POSTED) và hoàn ' +
      'tất luôn phiếu IQC liên kết',
    statusCode: HttpStatus.NO_CONTENT,
  })
  postSupplierReturn(
    @UUIDParam('supplierReturnId') supplierReturnId: string,
    @Body({ schema: postSupplierReturnReqSchema })
    body: PostSupplierReturnReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.supplierReturnsService.postSupplierReturn(
      supplierReturnId,
      body,
      payload.userId,
    );
  }
}
