import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, sql } from 'drizzle-orm';

import {
  asText,
  dateRangeConditions,
} from '../../common/summary/summary.sql.js';
import { vnTimestamp } from '../../common/utils/time.js';
import type { Database } from '../../database/database.type.js';
import { purchaseQuotations } from '../../database/schemas/index.js';
import type { GetQuotationStatusStatsReq } from './schemas/get-quotation-status-stats.req.schema.js';
import type { QuotationStatusStatRes } from './schemas/quotation-status-stat.res.schema.js';

@Injectable()
export class PurchaseQuotationsSummaryService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  getStatusStats(
    query: GetQuotationStatusStatsReq,
  ): Promise<QuotationStatusStatRes[]> {
    return this.db
      .select({
        status: asText(purchaseQuotations.status),
        quotationCount: sql<number>`count(*)::int`,
      })
      .from(purchaseQuotations)
      .where(
        and(
          ...dateRangeConditions(
            vnTimestamp(purchaseQuotations.createdAt),
            query,
          ),
        ),
      )
      .groupBy(purchaseQuotations.status)
      .orderBy(desc(sql`count(*)`), asc(purchaseQuotations.status));
  }
}
