import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { PartnerGroupsService } from './partner-groups.service.js';
import { PartnerGroupResDto } from './dto/partner-group.res.dto.js';
import { GetPartnerGroupsReqDto } from './dto/get-partner-groups.req.dto.js';

@ApiTags('BusinessPartner Groups')
@Controller('partner-groups')
export class PartnerGroupsController {
  constructor(private readonly partnerGroupsService: PartnerGroupsService) {}

  @Get()
  @ApiAuth({
    type: PartnerGroupResDto,
    summary: 'List business partner groups',
    isPaginated: true,
  })
  getPartnerGroups(
    @Query() reqDto: GetPartnerGroupsReqDto,
  ): Promise<OffsetPaginatedDto<PartnerGroupResDto>> {
    return this.partnerGroupsService.getPartnerGroups(reqDto);
  }
}
