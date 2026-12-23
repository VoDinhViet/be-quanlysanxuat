import { eq } from 'drizzle-orm';

import { roundDecimal } from '../../common/utils/decimal.js';
import type { DbTransaction } from '../../database/database.type.js';
import {
  OperationQuantitySource,
  OperationType,
  productionJobOperations,
} from '../../database/schemas/index.js';
import { getReceivedQuantityOfJobOperation } from '../outsourcing-receipts/outsourcing-received-quantity.query.js';
import { recordOperationQuantity } from './production-job-operation-quantity.js';
import { syncJobStatus } from './production-job-status.js';

export async function syncOutsourcedOperations(
  tx: DbTransaction,
  productionJobOperationIds: Iterable<string | null>,
  userId: string | null,
): Promise<void> {
  const operationIds = new Set<string>();
  for (const operationId of productionJobOperationIds) {
    if (operationId) {
      operationIds.add(operationId);
    }
  }

  const productionJobIds = new Set<string>();
  for (const operationId of [...operationIds].sort()) {
    const productionJobId = await recomputeOutsourcedOperationProgress(
      tx,
      operationId,
      userId,
    );
    if (productionJobId) {
      productionJobIds.add(productionJobId);
    }
  }

  for (const productionJobId of [...productionJobIds].sort()) {
    await syncJobStatus(tx, productionJobId, userId);
  }
}

async function recomputeOutsourcedOperationProgress(
  tx: DbTransaction,
  productionJobOperationId: string,
  userId: string | null,
): Promise<string | undefined> {
  const [operation] = await tx
    .select({
      type: productionJobOperations.type,
      productionJobId: productionJobOperations.productionJobId,
      completedQuantity: productionJobOperations.completedQuantity,
    })
    .from(productionJobOperations)
    .where(eq(productionJobOperations.id, productionJobOperationId))
    .for('no key update');

  if (!operation || operation.type !== OperationType.OUTSOURCE) {
    return;
  }

  const receivedQuantity = await getReceivedQuantityOfJobOperation(
    tx,
    productionJobOperationId,
  );

  const completedQuantityDelta = roundDecimal(
    receivedQuantity - operation.completedQuantity,
  );
  if (completedQuantityDelta !== 0) {
    await recordOperationQuantity(tx, {
      productionJobOperationId,
      completedQuantityDelta,
      rejectedQuantityDelta: 0,
      source: OperationQuantitySource.OUTSOURCING_RECEIPT,
      userId,
    });
  }

  return operation.productionJobId;
}
