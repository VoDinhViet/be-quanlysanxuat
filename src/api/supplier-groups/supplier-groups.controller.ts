import { Controller, Get, Query } from '@nestjs/common';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import {
  getSupplierGroupsReqSchema,
  type GetSupplierGroupsReq,
} from './schemas/get-supplier-groups.req.schema.js';
import { SupplierGroupsService } from './supplier-groups.service.js';
import type { SupplierGroupRes } from './schemas/supplier-group.res.schema.js';

@Controller('supplier-groups')
export class SupplierGroupsController {
  constructor(private readonly supplierGroupsService: SupplierGroupsService) {}

  @Get()
  @ApiAuth({ summary: 'List supplier groups' })
  getSupplierGroups(
    @Query({ schema: getSupplierGroupsReqSchema }) query: GetSupplierGroupsReq,
  ): Promise<OffsetPaginatedDto<SupplierGroupRes>> {
    return this.supplierGroupsService.getSupplierGroups(query);
  }
}
