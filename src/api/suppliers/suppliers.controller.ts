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
import { PageSupplierResDto } from './dto/page-supplier.res.dto.js';
import { SupplierRefResDto } from './dto/supplier-ref.res.dto.js';
import { SupplierResDto } from './dto/supplier.res.dto.js';
import { SupplierStatsResDto } from './dto/supplier-stats.res.dto.js';
import {
  type UpdateSupplierReq,
  updateSupplierReqSchema,
} from './schemas/update-supplier.req.schema.js';
import { SuppliersService } from './suppliers.service.js';

@ApiTags('Suppliers')
@Controller('suppliers')
export class SuppliersController {
  constructor(private readonly suppliersService: SuppliersService) {}

  @Get()
  @Permissions('suppliers:read')
  @ApiAuth({
    type: PageSupplierResDto,
    summary: 'List suppliers',
    isPaginated: true,
  })
  getSuppliers(
    @Query({ schema: getSuppliersReqSchema })
    query: GetSuppliersReq,
  ): Promise<OffsetPaginatedDto<PageSupplierResDto>> {
    return this.suppliersService.getSuppliers(query);
  }

  // Khai trước ':supplierId' để 'export', 'options' và 'stats' không bị bắt nhầm thành id.
  @Get('export')
  @Permissions('suppliers:read')
  @ApiAuth({
    summary:
      'Xuất Excel danh sách nhà cung cấp — cùng bộ lọc GET /suppliers, không phân trang (tối đa 10.000 dòng, quá thì E336)',
    fileType: XLSX_MIME,
  })
  exportSuppliers(
    @Query({ schema: exportSuppliersReqSchema })
    query: ExportSuppliersReq,
  ): Promise<StreamableFile> {
    return this.suppliersService.exportSuppliers(query);
  }

  @Get('options')
  @Permissions('suppliers:read')
  @ApiAuth({
    type: SupplierRefResDto,
    summary: 'List suppliers for dropdown',
    isArray: true,
  })
  getSupplierOptions(
    @Query({ schema: getSupplierOptionsReqSchema })
    query: GetSupplierOptionsReq,
  ): Promise<SupplierRefResDto[]> {
    return this.suppliersService.getSupplierOptions(query);
  }

  @Get('stats')
  @Permissions('suppliers:read')
  @ApiAuth({
    type: SupplierStatsResDto,
    summary: 'Get supplier stats (total / active / paused / stopped)',
  })
  getSupplierStats(): Promise<SupplierStatsResDto> {
    return this.suppliersService.getSupplierStats();
  }

  @Get(':supplierId')
  @Permissions('suppliers:read')
  @ApiAuth({
    type: SupplierResDto,
    summary: 'Get supplier detail',
  })
  getSupplier(
    @UUIDParam('supplierId') supplierId: string,
  ): Promise<SupplierResDto> {
    return this.suppliersService.getSupplier(supplierId);
  }

  @Post()
  @Permissions('suppliers:create')
  @ApiAuth({
    summary: 'Create supplier',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createSupplier(
    @Body({ schema: createSupplierReqSchema })
    body: CreateSupplierReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.suppliersService.createSupplier(body, payload.userId);
  }

  @Patch(':supplierId')
  @Permissions('suppliers:update')
  @ApiAuth({
    summary: 'Update supplier',
    statusCode: HttpStatus.NO_CONTENT,
  })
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
