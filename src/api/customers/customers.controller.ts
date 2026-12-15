import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import { CustomersSummaryService } from './customers-summary.service.js';
import { CustomersService } from './customers.service.js';
import { CustomerContactResDto } from './dto/customer-contact.res.dto.js';
import { CustomerOptionResDto } from './dto/customer-option.res.dto.js';
import { CustomerStatusStatResDto } from './dto/customer-status-stat.res.dto.js';
import { CustomerResDto } from './dto/customer.res.dto.js';
import { CreateCustomerReqDto } from './dto/create-customer.req.dto.js';
import { GetCustomerStatusStatsReqDto } from './dto/get-customer-status-stats.req.dto.js';
import { GetCustomerOptionsReqDto } from './dto/get-customer-options.req.dto.js';
import { GetCustomersReqDto } from './dto/get-customers.req.dto.js';
import { PageCustomerResDto } from './dto/page-customer.res.dto.js';
import { UpdateCustomerReqDto } from './dto/update-customer.req.dto.js';

@ApiTags('Customers')
@Controller('customers')
export class CustomersController {
  constructor(
    private readonly customersService: CustomersService,
    private readonly customersSummaryService: CustomersSummaryService,
  ) {}

  @Get()
  @Permissions('customers:read')
  @ApiAuth({
    type: PageCustomerResDto,
    summary: 'List customers',
    isPaginated: true,
  })
  getCustomers(
    @Query() reqDto: GetCustomersReqDto,
  ): Promise<OffsetPaginatedDto<PageCustomerResDto>> {
    return this.customersService.getCustomers(reqDto);
  }

  @Get('options')
  @Permissions('customers:read')
  @ApiAuth({
    type: CustomerOptionResDto,
    summary: 'List customers for dropdown',
    isArray: true,
  })
  getCustomerOptions(
    @Query() reqDto: GetCustomerOptionsReqDto,
  ): Promise<CustomerOptionResDto[]> {
    return this.customersService.getCustomerOptions(reqDto);
  }

  // Khai trước ':customerId' để 'status-stats' không bị bắt nhầm thành id.
  @Get('status-stats')
  @Permissions('customers:read')
  @ApiAuth({
    type: CustomerStatusStatResDto,
    summary: 'Count of customers grouped by status',
    isArray: true,
  })
  getCustomerStatusStats(
    @Query() reqDto: GetCustomerStatusStatsReqDto,
  ): Promise<CustomerStatusStatResDto[]> {
    return this.customersSummaryService.getCustomerStatusStats(reqDto);
  }

  @Get(':customerId')
  @Permissions('customers:read')
  @ApiAuth({
    type: CustomerResDto,
    summary: 'Get customer detail',
  })
  getCustomer(
    @UUIDParam('customerId') customerId: string,
  ): Promise<CustomerResDto> {
    return this.customersService.getCustomer(customerId);
  }

  @Get(':customerId/contacts')
  @Permissions('customers:read')
  @ApiAuth({
    type: CustomerContactResDto,
    summary: 'List contacts for a customer',
    isArray: true,
  })
  getCustomerContacts(
    @UUIDParam('customerId') customerId: string,
  ): Promise<CustomerContactResDto[]> {
    return this.customersService.getCustomerContacts(customerId);
  }

  @Post()
  @Permissions('customers:create')
  @ApiAuth({
    summary: 'Create customer',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createCustomer(
    @Body() reqDto: CreateCustomerReqDto,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.customersService.createCustomer(reqDto, payload.userId);
  }

  @Patch(':customerId')
  @Permissions('customers:update')
  @ApiAuth({
    summary: 'Update customer',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateCustomer(
    @UUIDParam('customerId') customerId: string,
    @Body() reqDto: UpdateCustomerReqDto,
  ): Promise<void> {
    return this.customersService.updateCustomer(customerId, reqDto);
  }

  @Delete(':customerId')
  @Permissions('customers:delete')
  @ApiAuth({
    summary: 'Delete customer (soft delete)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteCustomer(@UUIDParam('customerId') customerId: string): Promise<void> {
    return this.customersService.deleteCustomer(customerId);
  }
}
