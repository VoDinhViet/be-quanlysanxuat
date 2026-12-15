import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { CustomerGroupsService } from './customer-groups.service.js';
import { CustomerGroupResDto } from './dto/customer-group.res.dto.js';
import { GetCustomerGroupsReqDto } from './dto/get-customer-groups.req.dto.js';

@ApiTags('Customer Groups')
@Controller('customer-groups')
export class CustomerGroupsController {
  constructor(private readonly customerGroupsService: CustomerGroupsService) {}

  @Get()
  @ApiAuth({
    type: CustomerGroupResDto,
    summary: 'List customer groups',
    isPaginated: true,
  })
  getCustomerGroups(
    @Query() reqDto: GetCustomerGroupsReqDto,
  ): Promise<OffsetPaginatedDto<CustomerGroupResDto>> {
    return this.customerGroupsService.getCustomerGroups(reqDto);
  }
}
