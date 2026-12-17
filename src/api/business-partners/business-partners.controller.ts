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

import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { CurrentUser } from '../../decorators/current-user.decorator.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { UUIDParam } from '../../decorators/param.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import { BusinessPartnersSummaryService } from './business-partners-summary.service.js';
import { BusinessPartnersService } from './business-partners.service.js';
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
import type { BusinessPartnerOptionRes } from './schemas/business-partner-option.res.schema.js';
import type { BusinessPartnerStatusStatRes } from './schemas/business-partner-status-stat.res.schema.js';
import type { BusinessPartnerRes } from './schemas/business-partner.res.schema.js';
import type { PageBusinessPartnerRes } from './schemas/page-business-partner.res.schema.js';
import type { PartnerPersonRes } from './schemas/partner-person.res.schema.js';

@Controller('business-partners')
export class BusinessPartnersController {
  constructor(
    private readonly businessPartnersService: BusinessPartnersService,
    private readonly businessPartnersSummaryService: BusinessPartnersSummaryService,
  ) {}

  @Get()
  @Permissions('business-partners:read')
  @ApiAuth({ summary: 'List business partners' })
  getBusinessPartners(
    @Query({ schema: getBusinessPartnersReqSchema })
    query: GetBusinessPartnersReq,
  ): Promise<OffsetPaginatedDto<PageBusinessPartnerRes>> {
    return this.businessPartnersService.getBusinessPartners(query);
  }

  @Get('options')
  @Permissions('business-partners:read')
  @ApiAuth({ summary: 'List business partners for dropdown' })
  getBusinessPartnerOptions(
    @Query({ schema: getBusinessPartnerOptionsReqSchema })
    query: GetBusinessPartnerOptionsReq,
  ): Promise<BusinessPartnerOptionRes[]> {
    return this.businessPartnersService.getBusinessPartnerOptions(query);
  }

  // Khai trước ':partnerId' để 'status-stats' không bị bắt nhầm thành id.
  @Get('status-stats')
  @Permissions('business-partners:read')
  @ApiAuth({ summary: 'Count of business partners grouped by status' })
  getBusinessPartnerStatusStats(
    @Query({ schema: getBusinessPartnerStatusStatsReqSchema })
    query: GetBusinessPartnerStatusStatsReq,
  ): Promise<BusinessPartnerStatusStatRes[]> {
    return this.businessPartnersSummaryService.getBusinessPartnerStatusStats(
      query,
    );
  }

  @Get(':partnerId')
  @Permissions('business-partners:read')
  @ApiAuth({ summary: 'Get business partner detail' })
  getBusinessPartner(
    @UUIDParam('partnerId') partnerId: string,
  ): Promise<BusinessPartnerRes> {
    return this.businessPartnersService.getBusinessPartner(partnerId);
  }

  @Get(':partnerId/people')
  @Permissions('business-partners:read')
  @ApiAuth({ summary: 'List contact people of a business partner' })
  getPartnerPeople(
    @UUIDParam('partnerId') partnerId: string,
  ): Promise<PartnerPersonRes[]> {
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
