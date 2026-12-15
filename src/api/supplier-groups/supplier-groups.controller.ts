import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { GetSupplierGroupsReqDto } from './dto/get-supplier-groups.req.dto.js';
import { SupplierGroupResDto } from './dto/supplier-group.res.dto.js';
import { SupplierGroupsService } from './supplier-groups.service.js';

@ApiTags('Supplier Groups')
@Controller('supplier-groups')
export class SupplierGroupsController {
  constructor(private readonly supplierGroupsService: SupplierGroupsService) {}

  @Get()
  @ApiAuth({
    type: SupplierGroupResDto,
    summary: 'List supplier groups',
    isPaginated: true,
  })
  getSupplierGroups(
    @Query() reqDto: GetSupplierGroupsReqDto,
  ): Promise<OffsetPaginatedDto<SupplierGroupResDto>> {
    return this.supplierGroupsService.getSupplierGroups(reqDto);
  }
}
