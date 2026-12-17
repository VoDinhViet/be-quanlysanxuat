import { Controller, Get, Query } from '@nestjs/common';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { PartnerGroupsService } from './partner-groups.service.js';
import {
  getPartnerGroupsReqSchema,
  type GetPartnerGroupsReq,
} from './schemas/get-partner-groups.req.schema.js';
import type { PartnerGroupRes } from './schemas/partner-group.res.schema.js';

@Controller('partner-groups')
export class PartnerGroupsController {
  constructor(private readonly partnerGroupsService: PartnerGroupsService) {}

  @Get()
  @ApiAuth({ summary: 'List business partner groups' })
  getPartnerGroups(
    @Query({ schema: getPartnerGroupsReqSchema }) query: GetPartnerGroupsReq,
  ): Promise<OffsetPaginatedDto<PartnerGroupRes>> {
    return this.partnerGroupsService.getPartnerGroups(query);
  }
}
