import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  ne,
  sql,
} from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

import { limitOf, SummaryMetric } from '../../common/summary/summary.dto.js';
import type { DateRangeReqDto } from '../../common/summary/summary.dto.js';
import {
  asText,
  dateRangeConditions,
  TODAY,
} from '../../common/summary/summary.sql.js';
import type { Database } from '../../database/database.type.js';
import {
  businessPartners,
  OrderStatus,
  orders,
  productionJobs,
  ProductionJobStatus,
  productionOrders,
  ProductionOrderSourceType,
  users,
} from '../../database/schemas/index.js';
import type { GetOrderTopValueReq } from './schemas/get-order-top-value.req.schema.js';
import type { GetOrderProgressReq } from './schemas/get-order-progress.req.schema.js';
import type { GetOrderValueSummaryReq } from './schemas/get-order-value-summary.req.schema.js';
import type { GetOverdueOrdersReq } from './schemas/get-overdue-orders.req.schema.js';
import { OrderProgressResDto } from './dto/order-progress.res.dto.js';
import { OrderTopValueResDto } from './dto/order-top-value.res.dto.js';
import { OrderValueSummaryResDto } from './dto/order-value-summary.res.dto.js';
import { OverdueOrderResDto } from './dto/overdue-order.res.dto.js';
import {
  DEFAULT_ORDER_RANKING_LIMIT,
  IN_PRODUCTION_STATUSES,
  OrderValueGroupBy,
} from './orders-summary.constant.js';
import { toVndSql } from './orders.query.js';

interface OrderFilterInput {
  range: DateRangeReqDto;
  status?: OrderStatus;
  excludeRejected: boolean;
}

interface ValueSummaryScope {
  filters: SQL | undefined;
  ranking: SQL<number>;
  limit: number;
}

// Đơn ngoại tệ phải quy VND trước khi cộng.
const ORDER_TOTAL_VND = toVndSql(orders.total);
const TOTAL_VALUE = sql<number>`coalesce(sum(${ORDER_TOTAL_VND}), 0)::float8`;
const ORDER_COUNT = sql<number>`count(*)::int`;
const VALUE_AGGREGATES = { totalValue: TOTAL_VALUE, orderCount: ORDER_COUNT };

// Cột `date` ép thành chuỗi để trả đúng `YYYY-MM-DD` thay vì `Date` theo múi giờ máy chủ
const DUE_DATE_TEXT = asText(orders.dueDate);

@Injectable()
export class OrdersSummaryService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getOrderValueSummary(
    query: GetOrderValueSummaryReq,
  ): Promise<OrderValueSummaryResDto[]> {
    const groupBy = query.groupBy ?? OrderValueGroupBy.MONTH;
    const scope: ValueSummaryScope = {
      filters: this.buildOrderFilters({
        range: query,
        status: query.status,
        // Gom theo trạng thái mà bỏ đơn bị từ chối thì nhóm REJECTED không bao giờ hiện, và lọc
        // đúng một trạng thái thì loại trừ mâu thuẫn với điều kiện lọc
        excludeRejected:
          query.excludeRejected ??
          (groupBy !== OrderValueGroupBy.STATUS && !query.status),
      }),
      ranking: query.metric === SummaryMetric.COUNT ? ORDER_COUNT : TOTAL_VALUE,
      limit: limitOf(query, DEFAULT_ORDER_RANKING_LIMIT),
    };

    const valueGroups = await this.queryValueGroups(groupBy, scope, query);
    return plainToInstance(OrderValueSummaryResDto, valueGroups, {
      excludeExtraneousValues: true,
    });
  }

  async getOrderTopValue(
    query: GetOrderTopValueReq,
  ): Promise<OrderTopValueResDto[]> {
    const filters = and(
      this.buildOrderFilters({
        range: query,
        status: query.status,
        excludeRejected: query.excludeRejected ?? !query.status,
      }),
      query.minTotal === undefined
        ? undefined
        : gte(ORDER_TOTAL_VND, query.minTotal),
      query.maxTotal === undefined
        ? undefined
        : lt(ORDER_TOTAL_VND, query.maxTotal),
    );

    const topOrders = await this.db
      .select({
        id: orders.id,
        code: orders.code,
        partnerName: businessPartners.name,
        status: orders.status,
        dueDate: DUE_DATE_TEXT,
        totalValue: sql<number>`${ORDER_TOTAL_VND}::float8`,
      })
      .from(orders)
      .innerJoin(businessPartners, eq(businessPartners.id, orders.partnerId))
      .where(filters)
      .orderBy(desc(ORDER_TOTAL_VND), asc(orders.code))
      .limit(limitOf(query, DEFAULT_ORDER_RANKING_LIMIT));

    return plainToInstance(OrderTopValueResDto, topOrders, {
      excludeExtraneousValues: true,
    });
  }

  async getOverdueOrders(
    query: GetOverdueOrdersReq,
  ): Promise<OverdueOrderResDto[]> {
    const statuses = query.statuses?.length
      ? query.statuses
      : [...IN_PRODUCTION_STATUSES];

    const overdueOrders = await this.db
      .select({
        id: orders.id,
        code: orders.code,
        partnerName: businessPartners.name,
        status: orders.status,
        dueDate: DUE_DATE_TEXT,
      })
      .from(orders)
      .innerJoin(businessPartners, eq(businessPartners.id, orders.partnerId))
      .where(
        and(
          isNull(orders.deletedAt),
          inArray(orders.status, statuses),
          sql`${orders.dueDate} < ${TODAY} + ${query.dueWithinDays ?? 0}::int`,
        ),
      )
      .orderBy(asc(orders.dueDate), asc(orders.code))
      .limit(limitOf(query));

    return plainToInstance(OverdueOrderResDto, overdueOrders, {
      excludeExtraneousValues: true,
    });
  }

  async getOrderProgress(
    query: GetOrderProgressReq,
  ): Promise<OrderProgressResDto[]> {
    const jobCount = sql<number>`count(${productionJobs.id})::int`;
    const completedJobCount = sql<number>`(count(${productionJobs.id}) FILTER (WHERE ${eq(productionJobs.status, ProductionJobStatus.COMPLETED)}))::int`;

    const progresses = await this.db
      .select({
        id: orders.id,
        code: orders.code,
        partnerName: businessPartners.name,
        status: orders.status,
        dueDate: DUE_DATE_TEXT,
        jobCount,
        completedJobCount,
      })
      .from(orders)
      .innerJoin(businessPartners, eq(businessPartners.id, orders.partnerId))
      .leftJoin(
        productionOrders,
        and(
          eq(productionOrders.orderId, orders.id),
          eq(productionOrders.sourceType, ProductionOrderSourceType.ORDER),
        ),
      )
      .leftJoin(
        productionJobs,
        eq(productionJobs.productionOrderId, productionOrders.id),
      )
      .where(and(isNull(orders.deletedAt), this.buildProgressScope(query)))
      .groupBy(orders.id, businessPartners.name)
      .orderBy(asc(orders.dueDate), asc(orders.code))
      .limit(limitOf(query));

    return plainToInstance(OrderProgressResDto, progresses, {
      excludeExtraneousValues: true,
    });
  }

  private buildOrderFilters(input: OrderFilterInput): SQL | undefined {
    return and(
      isNull(orders.deletedAt),
      ...dateRangeConditions(orders.orderDate, input.range),
      input.excludeRejected
        ? ne(orders.status, OrderStatus.REJECTED)
        : undefined,
      input.status ? eq(orders.status, input.status) : undefined,
    );
  }

  // Có mã đơn thì xem đúng đơn đó dù đã xong; không thì chỉ các đơn đang sản xuất
  private buildProgressScope(query: GetOrderProgressReq): SQL | undefined {
    if (query.orderCode) {
      return eq(orders.code, query.orderCode);
    }

    return inArray(
      orders.status,
      query.status ? [query.status] : [...IN_PRODUCTION_STATUSES],
    );
  }

  private queryValueGroups(
    groupBy: OrderValueGroupBy,
    scope: ValueSummaryScope,
    query: GetOrderValueSummaryReq,
  ): Promise<OrderValueSummaryResDto[]> {
    switch (groupBy) {
      case OrderValueGroupBy.MONTH:
        return this.groupByMonth(scope);
      case OrderValueGroupBy.STATUS:
        return this.groupByStatus(scope);
      case OrderValueGroupBy.SALESPERSON:
        return this.groupBySalesperson(scope);
      case OrderValueGroupBy.PARTNER:
        return this.groupByPartner(scope, query);
    }
  }

  private groupByMonth(
    scope: ValueSummaryScope,
  ): Promise<OrderValueSummaryResDto[]> {
    const month = sql<string>`to_char(date_trunc('month', ${orders.orderDate}), 'YYYY-MM-DD')`;

    return this.db
      .select({ month, ...VALUE_AGGREGATES })
      .from(orders)
      .where(scope.filters)
      .groupBy(month)
      .orderBy(asc(month));
  }

  private groupByStatus(
    scope: ValueSummaryScope,
  ): Promise<OrderValueSummaryResDto[]> {
    return this.db
      .select({ status: orders.status, ...VALUE_AGGREGATES })
      .from(orders)
      .where(scope.filters)
      .groupBy(orders.status)
      .orderBy(desc(scope.ranking));
  }

  // Đơn chưa có người phụ trách không vào nhóm nào
  private groupBySalesperson(
    scope: ValueSummaryScope,
  ): Promise<OrderValueSummaryResDto[]> {
    return this.db
      .select({ salespersonName: users.fullName, ...VALUE_AGGREGATES })
      .from(orders)
      .innerJoin(users, eq(users.id, orders.assignedUserId))
      .where(scope.filters)
      .groupBy(users.id, users.fullName)
      .orderBy(desc(scope.ranking))
      .limit(scope.limit);
  }

  private groupByPartner(
    scope: ValueSummaryScope,
    query: GetOrderValueSummaryReq,
  ): Promise<OrderValueSummaryResDto[]> {
    // Lọc theo tổng giá trị đơn của khách trong kỳ, kể cả khi đang xếp theo số đơn
    const partnerTotal = sql`sum(${ORDER_TOTAL_VND})`;

    return this.db
      .select({ partnerName: businessPartners.name, ...VALUE_AGGREGATES })
      .from(orders)
      .innerJoin(businessPartners, eq(businessPartners.id, orders.partnerId))
      .where(scope.filters)
      .groupBy(businessPartners.id, businessPartners.name)
      .having(
        and(
          query.minTotal === undefined
            ? undefined
            : gte(partnerTotal, query.minTotal),
          query.maxTotal === undefined
            ? undefined
            : lt(partnerTotal, query.maxTotal),
        ),
      )
      .orderBy(desc(scope.ranking))
      .limit(scope.limit);
  }
}
