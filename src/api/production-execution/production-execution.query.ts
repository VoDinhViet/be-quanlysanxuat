import { and, eq, isNull, notExists, type SQL, sql } from 'drizzle-orm';
import { alias, QueryBuilder } from 'drizzle-orm/pg-core';

import {
  productionJobOperations,
  productionJobs,
  ProductionJobStatus,
} from '../../database/schemas/index.js';

/**
 * Điều kiện một dòng `production_job_operations` (kèm `production_jobs`) là công đoạn của Part đã
 * sẵn sàng làm: Job `IN_PROGRESS`, công đoạn chưa xong và mọi bước đứng trước (nếu có) đã xong.
 *
 * Rules:
 * - Bước đứng trước là dòng có `successorId` trỏ tới công đoạn này, nên công đoạn đầu của Part cha
 *   chỉ sẵn sàng khi mọi Part con đã xong bước cuối.
 * - Công đoạn đầu của Part lá không có bước trước nên sẵn sàng ngay khi Job `IN_PROGRESS`.
 * - Dùng `QueryBuilder` riêng để chỉ dựng SQL, không chạm kết nối DB.
 * - Luật này cũng được tính bằng JS ở `ProductionJobsService.getProductionJobOperations`
 *   (`isReady`); sửa một nơi phải sửa nơi kia.
 */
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
