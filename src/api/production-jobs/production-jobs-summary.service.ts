import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  asc,
  desc,
  eq,
  isNull,
  lt,
  ne,
  notInArray,
  sql,
} from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

import { limitOf } from '../../common/summary/summary.dto.js';
import {
  asNumber,
  asText,
  dateRangeConditions,
  daysSince,
  equalsText,
  TODAY,
} from '../../common/summary/summary.sql.js';
import { vnTimestamp } from '../../common/utils/time.js';
import type { Database } from '../../database/database.type.js';
import {
  items,
  orders,
  OrderStatus,
  productionJobOperations,
  productionJobs,
  ProductionJobStatus,
  productionOrders,
} from '../../database/schemas/index.js';
import type { GetLateProductionJobOperationsReq } from './schemas/get-late-production-job-operations.req.schema.js';
import type { GetProductionJobItemSummaryReq } from './schemas/get-production-job-item-summary.req.schema.js';
import type { GetProductionJobOperationTypeStatsReq } from './schemas/get-production-job-operation-type-stats.req.schema.js';
import { z } from 'zod';
import {
  lateProductionJobOperationResSchema,
  type LateProductionJobOperationRes,
} from './schemas/late-production-job-operation.res.schema.js';
import {
  productionJobItemSummaryResSchema,
  type ProductionJobItemSummaryRes,
} from './schemas/production-job-item-summary.res.schema.js';
import {
  productionJobOperationTypeStatResSchema,
  type ProductionJobOperationTypeStatRes,
} from './schemas/production-job-operation-type-stat.res.schema.js';

const DEFAULT_ITEM_SUMMARY_STATUS = ProductionJobStatus.COMPLETED;
const INACTIVE_ORDER_STATUSES = [OrderStatus.CANCELLED, OrderStatus.REJECTED];

@Injectable()
export class ProductionJobsSummaryService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getItemSummary(
    query: GetProductionJobItemSummaryReq,
  ): Promise<ProductionJobItemSummaryRes[]> {
    const jobCountByItem = await this.db
      .select({
        itemId: items.id,
        itemCode: items.code,
        itemName: items.name,
        jobCount: sql<number>`count(*)::int`,
      })
      .from(productionJobs)
      .innerJoin(items, eq(items.id, productionJobs.itemId))
      .where(
        and(
          equalsText(
            productionJobs.status,
            query.status ?? DEFAULT_ITEM_SUMMARY_STATUS,
          ),
          ...dateRangeConditions(vnTimestamp(productionJobs.createdAt), query),
        ),
      )
      .groupBy(items.id, items.code, items.name)
      .orderBy(desc(sql`count(*)`), asc(items.code))
      .limit(limitOf(query));

    return z.array(productionJobItemSummaryResSchema).parse(jobCountByItem);
  }

  async getLateOperations(
    query: GetLateProductionJobOperationsReq,
  ): Promise<LateProductionJobOperationRes[]> {
    const lateOperations = await this.db
      .select({
        orderCode: orders.code,
        jobCode: productionJobs.code,
        operationName: productionJobOperations.name,
        dueDate: asText(productionJobOperations.dueDate),
        daysOverdue: daysSince(productionJobOperations.dueDate),
        completedQuantity: asNumber(productionJobOperations.completedQuantity),
        jobQuantity: asNumber(productionJobs.quantity),
      })
      .from(productionJobOperations)
      .innerJoin(
        productionJobs,
        eq(productionJobs.id, productionJobOperations.productionJobId),
      )
      .innerJoin(
        productionOrders,
        eq(productionOrders.id, productionJobs.productionOrderId),
      )
      .innerJoin(orders, eq(orders.id, productionOrders.orderId))
      .where(and(...this.lateOperationConditions(query)))
      .orderBy(asc(productionJobOperations.dueDate), asc(productionJobs.code))
      .limit(limitOf(query));

    return z.array(lateProductionJobOperationResSchema).parse(lateOperations);
  }

  async getOperationTypeStats(
    query: GetProductionJobOperationTypeStatsReq,
  ): Promise<ProductionJobOperationTypeStatRes[]> {
    const operationCountByType = await this.db
      .select({
        type: asText(productionJobOperations.type),
        operationCount: sql<number>`count(*)::int`,
      })
      .from(productionJobOperations)
      .where(
        query.type
          ? equalsText(productionJobOperations.type, query.type)
          : undefined,
      )
      .groupBy(productionJobOperations.type)
      .orderBy(desc(sql`count(*)`), asc(productionJobOperations.type));

    return z
      .array(productionJobOperationTypeStatResSchema)
      .parse(operationCountByType);
  }

  private lateOperationConditions(
    query: GetLateProductionJobOperationsReq,
  ): SQL[] {
    const conditions: SQL[] = [
      sql`${productionJobOperations.dueDate} < ${TODAY}`,
      lt(productionJobOperations.completedQuantity, productionJobs.quantity),
      // Công đoạn đã đóng tay không còn trễ dù SL đạt chưa đủ.
      isNull(productionJobOperations.manualClosedAt),
      ne(productionJobs.status, ProductionJobStatus.COMPLETED),
      isNull(orders.deletedAt),
      notInArray(orders.status, INACTIVE_ORDER_STATUSES),
    ];
    if (!query.staleDays) {
      return conditions;
    }

    // Công đoạn chưa từng báo cáo (NULL) cũng tính là lâu không có tiến độ
    return [
      ...conditions,
      sql`(${productionJobOperations.lastReportedAt} IS NULL
        OR ${vnTimestamp(productionJobOperations.lastReportedAt)}::date < ${TODAY} - ${query.staleDays}::int)`,
    ];
  }
}
