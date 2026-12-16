import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';

import type { Database } from '../../database/database.type.js';
import { businessPartners } from '../../database/schemas/index.js';
import { BusinessPartnerStatusStatResDto } from './dto/business-partner-status-stat.res.dto.js';
import { GetBusinessPartnerStatusStatsReqDto } from './dto/get-business-partner-status-stats.req.dto.js';

@Injectable()
export class BusinessPartnersSummaryService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getBusinessPartnerStatusStats(
    reqDto: GetBusinessPartnerStatusStatsReqDto,
  ): Promise<BusinessPartnerStatusStatResDto[]> {
    const partnerCount = sql<number>`count(*)::int`;

    const statusStats = await this.db
      .select({ status: businessPartners.status, partnerCount })
      .from(businessPartners)
      .where(
        and(
          isNull(businessPartners.deletedAt),
          reqDto.status
            ? eq(businessPartners.status, reqDto.status)
            : undefined,
        ),
      )
      .groupBy(businessPartners.status)
      .orderBy(desc(partnerCount));

    return plainToInstance(BusinessPartnerStatusStatResDto, statusStats, {
      excludeExtraneousValues: true,
    });
  }
}
