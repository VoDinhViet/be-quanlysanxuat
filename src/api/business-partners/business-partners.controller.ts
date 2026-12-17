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
import { BusinessPartnersSummaryService } from './business-partners-summary.service.js';
import { BusinessPartnersService } from './business-partners.service.js';
import { PartnerPersonResDto } from './dto/partner-person.res.dto.js';
import { BusinessPartnerOptionResDto } from './dto/business-partner-option.res.dto.js';
import { BusinessPartnerStatusStatResDto } from './dto/business-partner-status-stat.res.dto.js';
import { BusinessPartnerResDto } from './dto/business-partner.res.dto.js';
import { PageBusinessPartnerResDto } from './dto/page-business-partner.res.dto.js';
import {
  type CreateBusinessPartnerReq,
  createBusinessPartnerReqSchema,
} from './schemas/create-business-partner.req.schema.js';
import {
  type GetBusinessPartnerOptionsReq,
  getBusinessPartnerOptionsReqSchema,
} from './schemas/get-business-partner-options.req.schema.js';
import {
  type GetBusinessPartnerStatusStatsReq,
  getBusinessPartnerStatusStatsReqSchema,
} from './schemas/get-business-partner-status-stats.req.schema.js';
import {
  type GetBusinessPartnersReq,
  getBusinessPartnersReqSchema,
} from './schemas/get-business-partners.req.schema.js';
import {
  type UpdateBusinessPartnerReq,
  updateBusinessPartnerReqSchema,
} from './schemas/update-business-partner.req.schema.js';

@ApiTags('Business Partners')
@Controller('business-partners')
export class BusinessPartnersController {
  constructor(
    private readonly businessPartnersService: BusinessPartnersService,
    private readonly businessPartnersSummaryService: BusinessPartnersSummaryService,
  ) {}

  @Get()
  @Permissions('business-partners:read')
  @ApiAuth({
    type: PageBusinessPartnerResDto,
    summary: 'List business partners',
    isPaginated: true,
  })
  getBusinessPartners(
    @Query({ schema: getBusinessPartnersReqSchema })
    query: GetBusinessPartnersReq,
  ): Promise<OffsetPaginatedDto<PageBusinessPartnerResDto>> {
    return this.businessPartnersService.getBusinessPartners(query);
  }

  @Get('options')
  @Permissions('business-partners:read')
  @ApiAuth({
    type: BusinessPartnerOptionResDto,
    summary: 'List business partners for dropdown',
    isArray: true,
  })
  getBusinessPartnerOptions(
    @Query({ schema: getBusinessPartnerOptionsReqSchema })
    query: GetBusinessPartnerOptionsReq,
  ): Promise<BusinessPartnerOptionResDto[]> {
    return this.businessPartnersService.getBusinessPartnerOptions(query);
  }

  // Khai trước ':partnerId' để 'status-stats' không bị bắt nhầm thành id.
  @Get('status-stats')
  @Permissions('business-partners:read')
  @ApiAuth({
    type: BusinessPartnerStatusStatResDto,
    summary: 'Count of business partners grouped by status',
    isArray: true,
  })
  getBusinessPartnerStatusStats(
    @Query({ schema: getBusinessPartnerStatusStatsReqSchema })
    query: GetBusinessPartnerStatusStatsReq,
  ): Promise<BusinessPartnerStatusStatResDto[]> {
    return this.businessPartnersSummaryService.getBusinessPartnerStatusStats(
      query,
    );
  }

  @Get(':partnerId')
  @Permissions('business-partners:read')
  @ApiAuth({
    type: BusinessPartnerResDto,
    summary: 'Get business partner detail',
  })
  getBusinessPartner(
    @UUIDParam('partnerId') partnerId: string,
  ): Promise<BusinessPartnerResDto> {
    return this.businessPartnersService.getBusinessPartner(partnerId);
  }

  @Get(':partnerId/people')
  @Permissions('business-partners:read')
  @ApiAuth({
    type: PartnerPersonResDto,
    summary: 'List contact people of a business partner',
    isArray: true,
  })
  getPartnerPeople(
    @UUIDParam('partnerId') partnerId: string,
  ): Promise<PartnerPersonResDto[]> {
    return this.businessPartnersService.getPartnerPeople(partnerId);
  }

  @Post()
  @Permissions('business-partners:create')
  @ApiAuth({
    summary: 'Create business partner',
    statusCode: HttpStatus.NO_CONTENT,
  })
  createBusinessPartner(
    @Body({ schema: createBusinessPartnerReqSchema })
    body: CreateBusinessPartnerReq,
    @CurrentUser() payload: JwtPayloadType,
  ): Promise<void> {
    return this.businessPartnersService.createBusinessPartner(
      body,
      payload.userId,
    );
  }

  @Patch(':partnerId')
  @Permissions('business-partners:update')
  @ApiAuth({
    summary: 'Update business partner',
    statusCode: HttpStatus.NO_CONTENT,
  })
  updateBusinessPartner(
    @UUIDParam('partnerId') partnerId: string,
    @Body({ schema: updateBusinessPartnerReqSchema })
    body: UpdateBusinessPartnerReq,
  ): Promise<void> {
    return this.businessPartnersService.updateBusinessPartner(partnerId, body);
  }

  @Delete(':partnerId')
  @Permissions('business-partners:delete')
  @ApiAuth({
    summary: 'Delete business partner (soft delete)',
    statusCode: HttpStatus.NO_CONTENT,
  })
  deleteBusinessPartner(
    @UUIDParam('partnerId') partnerId: string,
  ): Promise<void> {
    return this.businessPartnersService.deleteBusinessPartner(partnerId);
  }
}
