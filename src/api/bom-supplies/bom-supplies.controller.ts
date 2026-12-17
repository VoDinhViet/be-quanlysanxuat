import { Controller, Get, Query } from '@nestjs/common';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import { BomSuppliesService } from './bom-supplies.service.js';
import {
  getBomSuppliesReqSchema,
  type GetBomSuppliesReq,
} from './schemas/get-bom-supplies.req.schema.js';
import type { BomSupplyRes } from './schemas/bom-supply.res.schema.js';

@Controller('items/:itemId/bom/items/:bomItemId/supplies')
export class BomSuppliesController {
  constructor(private readonly bomSuppliesService: BomSuppliesService) {}

  @Get()
  @Permissions('items:read')
  @ApiAuth({
    summary: "List one BOM node's own directly-attached vật tư (SUPPLY)",
  })
  getBomSupplies(
    @UUIDParam('itemId') itemId: string,
    @UUIDParam('bomItemId') bomItemId: string,
    @Query({ schema: getBomSuppliesReqSchema }) query: GetBomSuppliesReq,
  ): Promise<OffsetPaginatedDto<BomSupplyRes>> {
    return this.bomSuppliesService.getBomSupplies(itemId, bomItemId, query);
  }
}
