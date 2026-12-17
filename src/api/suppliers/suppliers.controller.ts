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

import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import {
  type CreateSupplierReq,
  createSupplierReqSchema,
} from './schemas/create-supplier.req.schema.js';
import {
  type ExportSuppliersReq,
  exportSuppliersReqSchema,
} from './schemas/export-suppliers.req.schema.js';
import {
  type GetSupplierOptionsReq,
  getSupplierOptionsReqSchema,
} from './schemas/get-supplier-options.req.schema.js';
import {
  type GetSuppliersReq,
  getSuppliersReqSchema,
} from './schemas/get-suppliers.req.schema.js';
import {
  type UpdateSupplierReq,
  updateSupplierReqSchema,
} from './schemas/update-supplier.req.schema.js';
import { SuppliersService } from './suppliers.service.js';
import type { PageSupplierRes } from './schemas/page-supplier.res.schema.js';
import type { SupplierRefRes } from './schemas/supplier-ref.res.schema.js';
import type { SupplierStatsRes } from './schemas/supplier-stats.res.schema.js';
import type { SupplierRes } from './schemas/supplier.res.schema.js';

@Controller('suppliers')
export class SuppliersController {
  constructor(private readonly suppliersService: SuppliersService) {}

  @Get()
  @Permissions('suppliers:read')
  @ApiAuth({ summary: 'List suppliers' })
  getSuppliers(
    @Query({ schema: getSuppliersReqSchema })
    query: GetSuppliersReq,
  ): Promise<OffsetPaginatedDto<PageSupplierRes>> {
    return this.suppliersService.getSuppliers(query);
  }

  // Khai trước ':supplierId' để 'export', 'options' và 'stats' không bị bắt nhầm thành id.
  @Get('export')
  @Permissions('suppliers:read')
  @ApiAuth({
    summary:
      'Xuất Excel danh sách nhà cung cấp — cùng bộ lọc GET /suppliers, không phân trang (tối đa 10.000 dòng, quá thì E336)',
  })
  exportSuppliers(
    @Query({ schema: exportSuppliersReqSchema })
    query: ExportSuppliersReq,
  ): Promise<StreamableFile> {
    return this.suppliersService.exportSuppliers(query);
  }

  @Get('options')
  @Permissions('suppliers:read')
  @ApiAuth({ summary: 'List suppliers for dropdown' })
  getSupplierOptions(
    @Query({ schema: getSupplierOptionsReqSchema })
    query: GetSupplierOptionsReq,
  ): Promise<SupplierRefRes[]> {
    return this.suppliersService.getSupplierOptions(query);
  }

  @Get('stats')
  @Permissions('suppliers:read')
  @ApiAuth({
    summary: 'Get supplier stats (total / active / paused / stopped)',
  })
  getSupplierStats(): Promise<SupplierStatsRes> {
    return this.suppliersService.getSupplierStats();
  }

  @Get(':supplierId')
  @Permissions('suppliers:read')
  @ApiAuth({ summary: 'Get supplier detail' })
  getSupplier(
    @UUIDParam('supplierId') supplierId: string,
  ): Promise<SupplierRes> {
    return this.suppliersService.getSupplier(supplierId);
  }

  @Post()
  @Permissions('suppliers:create')
  @ApiAuth({ summary: 'Create supplier', statusCode: HttpStatus.NO_CONTENT })
  createSupplier(
    @Body({ schema: createSupplierReqSchema })
    body: CreateSupplierReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.suppliersService.createSupplier(body, payload.userId);
  }

  @Patch(':supplierId')
  @Permissions('suppliers:update')
  @ApiAuth({ summary: 'Update supplier', statusCode: HttpStatus.NO_CONTENT })
  updateSupplier(
    @UUIDParam('supplierId') supplierId: string,
    @Body({ schema: updateSupplierReqSchema })
    body: UpdateSupplierReq,
  ): Promise<void> {
    return this.suppliersService.updateSupplier(supplierId, body);
  }

  @Delete(':supplierId')
  @Permissions('suppliers:delete')
  @ApiAuth({
    summary: 'Delete supplier (soft delete)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteSupplier(@UUIDParam('supplierId') supplierId: string): Promise<void> {
    return this.suppliersService.deleteSupplier(supplierId);
  }
}
