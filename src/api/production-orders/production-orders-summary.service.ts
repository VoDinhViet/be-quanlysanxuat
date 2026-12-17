import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import { and, asc, desc, eq, isNull, ne, sql } from 'drizzle-orm';

import { limitOf } from '../../common/summary/summary.dto.js';
import {
  asText,
  dateRangeConditions,
} from '../../common/summary/summary.sql.js';
import { vnTimestamp } from '../../common/utils/time.js';
import type { Database } from '../../database/database.type.js';
import {
  orders,
  productionOrders,
  ProductionOrderStatus,
} from '../../database/schemas/index.js';
import type { GetOpenProductionOrdersReq } from './schemas/get-open-production-orders.req.schema.js';
import type { GetProductionOrderStatusStatsReq } from './schemas/get-production-order-status-stats.req.schema.js';
import { OpenProductionOrderResDto } from './dto/open-production-order.res.dto.js';
import { ProductionOrderStatusStatResDto } from './dto/production-order-status-stat.res.dto.js';

@Injectable()
export class ProductionOrdersSummaryService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getOpenProductionOrders(
    query: GetOpenProductionOrdersReq,
  ): Promise<OpenProductionOrderResDto[]> {
    const openProductionOrders = await this.db
      .select({
        id: productionOrders.id,
        code: productionOrders.code,
        orderCode: orders.code,
        status: asText(productionOrders.status),
      })
      .from(productionOrders)
      .innerJoin(orders, eq(orders.id, productionOrders.orderId))
      .where(
        and(
          ne(productionOrders.status, ProductionOrderStatus.COMPLETED),
          isNull(orders.deletedAt),
        ),
      )
      .orderBy(asc(productionOrders.code))
      .limit(limitOf(query));

    return plainToInstance(OpenProductionOrderResDto, openProductionOrders, {
      excludeExtraneousValues: true,
    });
  }

  async getProductionOrderStatusStats(
    query: GetProductionOrderStatusStatsReq,
  ): Promise<ProductionOrderStatusStatResDto[]> {
    const statusCounts = await this.db
      .select({
        status: asText(productionOrders.status),
        productionOrderCount: sql<number>`count(*)::int`,
      })
      .from(productionOrders)
      .where(
        and(
          ...dateRangeConditions(
            vnTimestamp(productionOrders.createdAt),
            query,
          ),
        ),
      )
      .groupBy(productionOrders.status)
      .orderBy(desc(sql`count(*)`), asc(productionOrders.status));

    return plainToInstance(ProductionOrderStatusStatResDto, statusCounts, {
      excludeExtraneousValues: true,
    });
  }
}
