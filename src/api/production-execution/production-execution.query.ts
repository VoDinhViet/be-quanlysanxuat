import { and, eq, isNull, notExists, or, type SQL, sql } from 'drizzle-orm';
import { alias, QueryBuilder } from 'drizzle-orm/pg-core';

import { unaccentILike } from '../../common/utils/search.js';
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
