import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import {
  getSupplierGroupsReqSchema,
  type GetSupplierGroupsReq,
} from './schemas/get-supplier-groups.req.schema.js';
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
    @Query({ schema: getSupplierGroupsReqSchema }) query: GetSupplierGroupsReq,
  ): Promise<OffsetPaginatedDto<SupplierGroupResDto>> {
    return this.supplierGroupsService.getSupplierGroups(query);
  }
}
