import { and, eq, gte, sql } from 'drizzle-orm';

import type { DbTransaction } from '../../database/database.type.js';
import {
  OperationQuantitySource,
  productionJobOperationQuantityLogs,
  productionJobOperations,
} from '../../database/schemas/index.js';

export type OperationQuantityChange = {
  productionJobOperationId: string;
  completedQuantityDelta: number;
  rejectedQuantityDelta: number;
  source: OperationQuantitySource;
  reportId?: string;
  ncrId?: string;
  userId: string | null;
};

export async function recordOperationQuantity(
  tx: DbTransaction,
  change: OperationQuantityChange,
): Promise<boolean> {
  const { userId, ...quantityLog } = change;

  const updatedOperations = await tx
    .update(productionJobOperations)
    .set({
      completedQuantity: sql`${productionJobOperations.completedQuantity} + ${change.completedQuantityDelta}`,
      rejectedQuantity: sql`${productionJobOperations.rejectedQuantity} + ${change.rejectedQuantityDelta}`,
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
    .returning({ id: productionJobOperations.id });

  if (!updatedOperations.length) {
    return false;
  }

  await tx
    .insert(productionJobOperationQuantityLogs)
    .values({ ...quantityLog, createdBy: userId });

  return true;
}
