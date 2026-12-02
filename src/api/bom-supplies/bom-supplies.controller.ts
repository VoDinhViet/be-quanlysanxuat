import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto';
import { ApiAuth } from '../../decorators/http.decorators';
import { UUIDParam } from '../../decorators/param.decorators';
import { Permissions } from '../../decorators/permissions.decorator';
import { BomSuppliesService } from './bom-supplies.service';
import { BomSupplyResDto } from './dto/bom-supply.res.dto';
import { GetBomSuppliesReqDto } from './dto/get-bom-supplies.req.dto';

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
    @Query() reqDto: GetBomSuppliesReqDto,
  ): Promise<OffsetPaginatedDto<BomSupplyResDto>> {
    return this.bomSuppliesService.getBomSupplies(itemId, bomItemId, reqDto);
  }
}
