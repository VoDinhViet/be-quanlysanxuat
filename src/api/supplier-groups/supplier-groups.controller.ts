import { Controller, Get, Query } from '@nestjs/common';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import {
  getSupplierGroupsReqSchema,
  type GetSupplierGroupsReq,
} from './schemas/get-supplier-groups.req.schema.js';
import { SupplierGroupResDto } from './dto/supplier-group.res.dto.js';
import { SupplierGroupsService } from './supplier-groups.service.js';

@Controller('supplier-groups')
export class SupplierGroupsController {
  constructor(private readonly supplierGroupsService: SupplierGroupsService) {}

  @Get()
  @ApiAuth({ summary: 'List supplier groups' })
  getSupplierGroups(
    @Query({ schema: getSupplierGroupsReqSchema }) query: GetSupplierGroupsReq,
  ): Promise<OffsetPaginatedDto<SupplierGroupResDto>> {
    return this.supplierGroupsService.getSupplierGroups(query);
  }
}
