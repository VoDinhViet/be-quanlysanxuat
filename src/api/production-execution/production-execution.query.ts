import {
  and,
  eq,
  gte,
  isNull,
  lte,
  notExists,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { alias, QueryBuilder } from 'drizzle-orm/pg-core';

import { containsPattern, unaccentILike } from '../../common/utils/search.js';
import {
  items,
  orders,
  productionJobOperations,
  productionJobs,
  ProductionJobStatus,
} from '../../database/schemas/index.js';

export function jobSearchCondition(keyword: string): SQL | undefined {
  return or(
    unaccentILike(productionJobs.code, keyword),
    unaccentILike(orders.code, keyword),
    unaccentILike(orders.buyerPoNo, keyword),
    unaccentILike(items.code, keyword),
    unaccentILike(productionJobs.itemRevision, keyword),
    unaccentILike(items.name, keyword),
  );
}

export function jobFilterCondition(filter: {
  partnerId?: string;
  startDate?: Date;
  endDate?: Date;
  q?: string;
}): SQL | undefined {
  return and(
    filter.partnerId ? eq(orders.partnerId, filter.partnerId) : undefined,
    filter.startDate ? gte(orders.dueDate, filter.startDate) : undefined,
    filter.endDate ? lte(orders.dueDate, filter.endDate) : undefined,
    filter.q ? jobSearchCondition(containsPattern(filter.q)) : undefined,
  );
}

export function readyPartCondition(): SQL {
  const predecessor = alias(productionJobOperations, 'predecessor');
  const queryBuilder = new QueryBuilder();

  return sql`${eq(productionJobs.status, ProductionJobStatus.IN_PROGRESS)}
    and ${isNull(productionJobOperations.completedDate)}
    and ${notExists(
      queryBuilder
        .select({ id: predecessor.id })
        .from(predecessor)
        .where(
          and(
            eq(predecessor.successorId, productionJobOperations.id),
            isNull(predecessor.completedDate),
          ),
        ),
    )}`;
}
