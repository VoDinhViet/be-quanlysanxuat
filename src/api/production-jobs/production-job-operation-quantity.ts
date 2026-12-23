import { HttpStatus } from '@nestjs/common';
import { and, eq, gte, sql } from 'drizzle-orm';

import { roundDecimal } from '../../common/utils/decimal.js';
import { vnToday } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { DbTransaction } from '../../database/database.type.js';
import {
  OperationQuantitySource,
  OperationType,
  productionJobBomItems,
  productionJobOperationQuantityLogs,
  productionJobOperations,
  productionJobs,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';

export type OperationQuantityChange = {
  productionJobOperationId: string;
  completedQuantityDelta: number;
  rejectedQuantityDelta: number;
  source: OperationQuantitySource;
  reportId?: string;
  ncrId?: string;
  userId: string | null;
};

export function isCompletedByQuantity(operation: {
  type: OperationType;
  usesNgThreshold: boolean;
  completedQuantity: number;
  plannedQuantity: number;
}): boolean {
  const mustBeClosedByHand =
    operation.usesNgThreshold && operation.type !== OperationType.OUTSOURCE;

  return (
    !mustBeClosedByHand &&
    roundDecimal(operation.completedQuantity) >=
      roundDecimal(operation.plannedQuantity)
  );
}

export async function recordOperationQuantity(
  tx: DbTransaction,
  change: OperationQuantityChange,
): Promise<void> {
  const { userId, ...quantityLog } = change;
  const isReported =
    change.source === OperationQuantitySource.WORKER_REPORT ||
    change.source === OperationQuantitySource.OUTSOURCING_RECEIPT;

  const [operation] = await tx
    .update(productionJobOperations)
    .set({
      completedQuantity: sql`${productionJobOperations.completedQuantity} + ${change.completedQuantityDelta}`,
      rejectedQuantity: sql`${productionJobOperations.rejectedQuantity} + ${change.rejectedQuantityDelta}`,
      ...(isReported && { lastReportedAt: new Date() }),
    })
    .where(
      and(
        eq(productionJobOperations.id, change.productionJobOperationId),
        gte(
          productionJobOperations.rejectedQuantity,
          -change.rejectedQuantityDelta,
        ),
      ),
    )
    .returning({
      id: productionJobOperations.id,
      type: productionJobOperations.type,
      productionJobId: productionJobOperations.productionJobId,
      productionJobBomItemId: productionJobOperations.productionJobBomItemId,
      completedQuantity: productionJobOperations.completedQuantity,
      completedDate: productionJobOperations.completedDate,
      manualClosedAt: productionJobOperations.manualClosedAt,
    });

  if (!operation) {
    throw new AppException(ErrorCode.E379, HttpStatus.BAD_REQUEST);
  }

  await tx
    .insert(productionJobOperationQuantityLogs)
    .values({ ...quantityLog, createdBy: userId });

  if (!operation.manualClosedAt) {
    await updateCompletedDate(tx, operation);
  }
}

async function updateCompletedDate(
  tx: DbTransaction,
  operation: {
    id: string;
    type: OperationType;
    productionJobId: string;
    productionJobBomItemId: string;
    completedQuantity: number;
    completedDate: Date | null;
  },
): Promise<void> {
  const [plan] = await tx
    .select({
      plannedQuantity: productionJobBomItems.plannedQuantity,
      usesNgThreshold: productionJobs.usesNgThreshold,
    })
    .from(productionJobBomItems)
    .innerJoin(productionJobs, eq(productionJobs.id, operation.productionJobId))
    .where(eq(productionJobBomItems.id, operation.productionJobBomItemId));

  const isCompleted = isCompletedByQuantity({ ...operation, ...plan });
  if (isCompleted === (operation.completedDate !== null)) {
    return;
  }

  await tx
    .update(productionJobOperations)
    .set({ completedDate: isCompleted ? vnToday() : null })
    .where(eq(productionJobOperations.id, operation.id));
}
