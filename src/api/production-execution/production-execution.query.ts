import { and, eq, isNull, notExists, type SQL, sql } from 'drizzle-orm';
import { alias, QueryBuilder } from 'drizzle-orm/pg-core';

import {
  productionJobOperations,
  productionJobs,
  ProductionJobStatus,
} from '../../database/schemas/index.js';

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
