import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto';
import { ApiAuth } from '../../decorators/http.decorators';
import { CustomerGroupsService } from './customer-groups.service';
import { CustomerGroupResDto } from './dto/customer-group.res.dto';
import { GetCustomerGroupsReqDto } from './dto/get-customer-groups.req.dto';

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
