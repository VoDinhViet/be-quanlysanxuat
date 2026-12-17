import { Controller, Get, Query } from '@nestjs/common';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { PartnerGroupsService } from './partner-groups.service.js';
import { PartnerGroupResDto } from './dto/partner-group.res.dto.js';
import {
  getPartnerGroupsReqSchema,
  type GetPartnerGroupsReq,
} from './schemas/get-partner-groups.req.schema.js';

@Controller('partner-groups')
export class PartnerGroupsController {
  constructor(private readonly partnerGroupsService: PartnerGroupsService) {}

  @Get()
  @ApiAuth({ summary: 'List business partner groups' })
  getPartnerGroups(
    @Query({ schema: getPartnerGroupsReqSchema }) query: GetPartnerGroupsReq,
  ): Promise<OffsetPaginatedDto<PartnerGroupResDto>> {
    return this.partnerGroupsService.getPartnerGroups(query);
  }
}
