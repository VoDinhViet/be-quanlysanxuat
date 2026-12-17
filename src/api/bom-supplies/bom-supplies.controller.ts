import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import { BomSuppliesService } from './bom-supplies.service.js';
import { BomSupplyResDto } from './dto/bom-supply.res.dto.js';
import {
  getBomSuppliesReqSchema,
  type GetBomSuppliesReq,
} from './schemas/get-bom-supplies.req.schema.js';

@ApiTags('Boms')
@Controller('items/:itemId/bom/items/:bomItemId/supplies')
export class BomSuppliesController {
  constructor(private readonly bomSuppliesService: BomSuppliesService) {}

  @Get()
  @Permissions('items:read')
  @ApiAuth({
    type: BomSupplyResDto,
    summary: "List one BOM node's own directly-attached vật tư (SUPPLY)",
    isPaginated: true,
  })
  getBomSupplies(
    @UUIDParam('itemId') itemId: string,
    @UUIDParam('bomItemId') bomItemId: string,
    @Query({ schema: getBomSuppliesReqSchema }) query: GetBomSuppliesReq,
  ): Promise<OffsetPaginatedDto<BomSupplyResDto>> {
    return this.bomSuppliesService.getBomSupplies(itemId, bomItemId, query);
  }
}
