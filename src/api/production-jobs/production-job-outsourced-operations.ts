import { and, eq, sql } from 'drizzle-orm';

import { roundDecimal } from '../../common/utils/decimal.js';
import type { DbTransaction } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  OperationQuantitySource,
  OperationType,
  outsourcingOrderItems,
  outsourcingReceiptItems,
  outsourcingReceipts,
  OutsourcingReceiptStatus,
  productionJobOperations,
  supplierReturns,
} from '../../database/schemas/index.js';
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

  const [[{ receivedQuantity: rawReceivedQuantity }], [{ returnedQuantity }]] =
    await Promise.all([
      tx
        .select({
          receivedQuantity:
            sql<number>`coalesce(sum(${outsourcingReceiptItems.quantity}), 0)`.mapWith(
              Number,
            ),
        })
        .from(outsourcingOrderItems)
        .innerJoin(
          outsourcingReceiptItems,
          eq(
            outsourcingReceiptItems.outsourcingOrderItemId,
            outsourcingOrderItems.id,
          ),
        )
        .innerJoin(
          outsourcingReceipts,
          and(
            eq(
              outsourcingReceipts.id,
              outsourcingReceiptItems.outsourcingReceiptId,
            ),
            eq(outsourcingReceipts.status, OutsourcingReceiptStatus.POSTED),
          ),
        )
        .where(
          eq(
            outsourcingOrderItems.productionJobOperationId,
            productionJobOperationId,
          ),
        ),
      tx
        .select({
          returnedQuantity:
            sql<number>`coalesce(sum(${supplierReturns.quantity}), 0)`.mapWith(
              Number,
            ),
        })
        .from(outsourcingOrderItems)
        .innerJoin(
          outsourcingReceiptItems,
          eq(
            outsourcingReceiptItems.outsourcingOrderItemId,
            outsourcingOrderItems.id,
          ),
        )
        .innerJoin(
          supplierReturns,
          eq(
            supplierReturns.outsourcingReceiptItemId,
            outsourcingReceiptItems.id,
          ),
        )
        .where(
          and(
            eq(
              outsourcingOrderItems.productionJobOperationId,
              productionJobOperationId,
            ),
            eq(supplierReturns.status, InventoryDocumentStatus.POSTED),
          ),
        ),
    ]);

  const receivedQuantity = Math.max(rawReceivedQuantity - returnedQuantity, 0);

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
