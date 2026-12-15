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
import { CreateSupplierReqDto } from './dto/create-supplier.req.dto.js';
import { ExportSuppliersReqDto } from './dto/export-suppliers.req.dto.js';
import { GetSupplierOptionsReqDto } from './dto/get-supplier-options.req.dto.js';
import { GetSuppliersReqDto } from './dto/get-suppliers.req.dto.js';
import { PageSupplierResDto } from './dto/page-supplier.res.dto.js';
import { SupplierRefResDto } from './dto/supplier-ref.res.dto.js';
import { SupplierResDto } from './dto/supplier.res.dto.js';
import { SupplierStatsResDto } from './dto/supplier-stats.res.dto.js';
import { UpdateSupplierReqDto } from './dto/update-supplier.req.dto.js';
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
    @Query() reqDto: GetSuppliersReqDto,
  ): Promise<OffsetPaginatedDto<PageSupplierResDto>> {
    return this.suppliersService.getSuppliers(reqDto);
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
    @Query() reqDto: ExportSuppliersReqDto,
  ): Promise<StreamableFile> {
    return this.suppliersService.exportSuppliers(reqDto);
  }

  @Get('options')
  @Permissions('suppliers:read')
  @ApiAuth({
    type: SupplierRefResDto,
    summary: 'List suppliers for dropdown',
    isArray: true,
  })
  getSupplierOptions(
    @Query() reqDto: GetSupplierOptionsReqDto,
  ): Promise<SupplierRefResDto[]> {
    return this.suppliersService.getSupplierOptions(reqDto);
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
    @Body() reqDto: CreateSupplierReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.suppliersService.createSupplier(reqDto, payload.userId);
  }

  @Patch(':supplierId')
  @Permissions('suppliers:update')
  @ApiAuth({
    summary: 'Update supplier',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateSupplier(
    @UUIDParam('supplierId') supplierId: string,
    @Body() reqDto: UpdateSupplierReqDto,
  ): Promise<void> {
    return this.suppliersService.updateSupplier(supplierId, reqDto);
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
