import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

import { limitOf } from '../../common/summary/summary.dto.js';
import {
  asText,
  dateRangeAndStatusConditions,
  daysSince,
  TODAY,
} from '../../common/summary/summary.sql.js';
import { vnTimestamp } from '../../common/utils/time.js';
import type { Database } from '../../database/database.type.js';
import { outsourcingOrders, suppliers } from '../../database/schemas/index.js';
import type { GetOutsourcingOrderSummaryReq } from './schemas/get-outsourcing-order-summary.req.schema.js';
import type { GetOverdueOutsourcingOrdersReq } from './schemas/get-overdue-outsourcing-orders.req.schema.js';
import { OutsourcingOrderSummaryResDto } from './dto/outsourcing-order-summary.res.dto.js';
import { OverdueOutsourcingOrderResDto } from './dto/overdue-outsourcing-order.res.dto.js';
import {
  OUTSOURCING_AWAITING_RETURN_STATUSES,
  OutsourcingOrderSummaryGroupBy,
} from './outsourcing-orders.constant.js';

@Injectable()
export class OutsourcingOrdersSummaryService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getOrderSummary(
    query: GetOutsourcingOrderSummaryReq,
  ): Promise<OutsourcingOrderSummaryResDto[]> {
    const conditions = dateRangeAndStatusConditions(
      vnTimestamp(outsourcingOrders.createdAt),
      outsourcingOrders.status,
      query,
    );
    const limit = limitOf(query);
    const orderCounts =
      query.groupBy === OutsourcingOrderSummaryGroupBy.SUPPLIER
        ? await this.countBySupplier(conditions, limit)
        : await this.countByStatus(conditions, limit);

    return plainToInstance(OutsourcingOrderSummaryResDto, orderCounts, {
      excludeExtraneousValues: true,
    });
  }

  async getOverdueOrders(
    query: GetOverdueOutsourcingOrdersReq,
  ): Promise<OverdueOutsourcingOrderResDto[]> {
    const overdueOrders = await this.db
      .select({
        id: outsourcingOrders.id,
        code: outsourcingOrders.code,
        supplierName: suppliers.name,
        expectedReturnDate: asText(outsourcingOrders.expectedReturnDate),
        daysOverdue: daysSince(outsourcingOrders.expectedReturnDate),
        status: asText(outsourcingOrders.status),
      })
      .from(outsourcingOrders)
      .innerJoin(suppliers, eq(suppliers.id, outsourcingOrders.supplierId))
      .where(
        and(
          inArray(
            outsourcingOrders.status,
            OUTSOURCING_AWAITING_RETURN_STATUSES,
          ),
          sql`${outsourcingOrders.expectedReturnDate} < ${TODAY}`,
        ),
      )
      .orderBy(asc(outsourcingOrders.expectedReturnDate))
      .limit(limitOf(query));

    return plainToInstance(OverdueOutsourcingOrderResDto, overdueOrders, {
      excludeExtraneousValues: true,
    });
  }

  private countByStatus(
    conditions: SQL[],
    limit: number,
  ): Promise<OutsourcingOrderSummaryResDto[]> {
    return this.db
      .select({
        status: asText(outsourcingOrders.status),
        orderCount: sql<number>`count(*)::int`,
      })
      .from(outsourcingOrders)
      .where(and(...conditions))
      .groupBy(outsourcingOrders.status)
      .orderBy(desc(sql`count(*)`), asc(outsourcingOrders.status))
      .limit(limit);
  }

  private countBySupplier(
    conditions: SQL[],
    limit: number,
  ): Promise<OutsourcingOrderSummaryResDto[]> {
    return this.db
      .select({
        supplierId: suppliers.id,
        supplierName: suppliers.name,
        orderCount: sql<number>`count(*)::int`,
      })
      .from(outsourcingOrders)
      .innerJoin(suppliers, eq(suppliers.id, outsourcingOrders.supplierId))
      .where(and(...conditions))
      .groupBy(suppliers.id, suppliers.name)
      .orderBy(desc(sql`count(*)`), asc(suppliers.name))
      .limit(limit);
  }
}
