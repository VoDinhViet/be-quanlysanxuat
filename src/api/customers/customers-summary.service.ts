import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';

import type { Database } from '../../database/database.type.js';
import { customers } from '../../database/schemas/index.js';
import { CustomerStatusStatResDto } from './dto/customer-status-stat.res.dto.js';
import { GetCustomerStatusStatsReqDto } from './dto/get-customer-status-stats.req.dto.js';

@Injectable()
export class CustomersSummaryService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getCustomerStatusStats(
    reqDto: GetCustomerStatusStatsReqDto,
  ): Promise<CustomerStatusStatResDto[]> {
    const customerCount = sql<number>`count(*)::int`;

    const statusStats = await this.db
      .select({ status: customers.status, customerCount })
      .from(customers)
      .where(
        and(
          isNull(customers.deletedAt),
          reqDto.status ? eq(customers.status, reqDto.status) : undefined,
        ),
      )
      .groupBy(customers.status)
      .orderBy(desc(customerCount));

    return plainToInstance(CustomerStatusStatResDto, statusStats, {
      excludeExtraneousValues: true,
    });
  }
}
