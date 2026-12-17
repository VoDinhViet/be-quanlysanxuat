import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';

import type { Database } from '../../database/database.type.js';
import { businessPartners } from '../../database/schemas/index.js';
import type { GetBusinessPartnerStatusStatsReq } from './schemas/get-business-partner-status-stats.req.schema.js';
import { z } from 'zod';
import {
  businessPartnerStatusStatResSchema,
  type BusinessPartnerStatusStatRes,
} from './schemas/business-partner-status-stat.res.schema.js';

@Injectable()
export class BusinessPartnersSummaryService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getBusinessPartnerStatusStats(
    query: GetBusinessPartnerStatusStatsReq,
  ): Promise<BusinessPartnerStatusStatRes[]> {
    const partnerCount = sql<number>`count(*)::int`;

    const statusStats = await this.db
      .select({ status: businessPartners.status, partnerCount })
      .from(businessPartners)
      .where(
        and(
          isNull(businessPartners.deletedAt),
          query.status ? eq(businessPartners.status, query.status) : undefined,
        ),
      )
      .groupBy(businessPartners.status)
      .orderBy(desc(partnerCount));

    return z.array(businessPartnerStatusStatResSchema).parse(statusStats);
  }
}
