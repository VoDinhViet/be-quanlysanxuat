import { HttpStatus } from '@nestjs/common';
import { and, count, eq, isNull, ne, sql } from 'drizzle-orm';

import { groupBy } from '../../common/utils/array.js';
import { roundDecimal } from '../../common/utils/decimal.js';
import { plannedSupplyQuantity } from '../../common/utils/supply-quantity.js';
import { vnToday } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  OperationQuantitySource,
  InventoryDocumentStatus,
  items,
  ncrs,
  OperationType,
  OutsourcingReceiptStatus,
  outsourcingOrderItems,
  outsourcingReceiptItems,
  outsourcingReceipts,
  productionJobBomItems,
  ProductionJobBomItemType,
  productionJobOperations,
  productionJobs,
  ProductionJobStatus,
  ProductionOrderLogAction,
  productionOrderLogs,
  productionOrders,
  ProductionOrderStatus,
  supplierReturns,
  units,
  UnitType,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { closeNcrIfProductionOrdersDone } from '../ncrs/ncrs.write.js';
import { recordOperationQuantity } from './production-job-operation-quantity.js';

export async function countOpenOperations(
  executor: Database | DbTransaction,
  productionJobId: string,
  isFinishedGoodStep: boolean,
): Promise<number> {
  const [{ total }] = await executor
    .select({ total: count() })
    .from(productionJobOperations)
    .innerJoin(
      productionJobBomItems,
      eq(
        productionJobBomItems.id,
        productionJobOperations.productionJobBomItemId,
      ),
    )
    .where(
      and(
        eq(productionJobOperations.productionJobId, productionJobId),
        isFinishedGoodStep
          ? eq(productionJobBomItems.itemType, ProductionJobBomItemType.FG)
          : ne(productionJobBomItems.itemType, ProductionJobBomItemType.FG),
        isNull(productionJobOperations.completedDate),
      ),
    );

  return total;
}

export async function completeProductionOrderIfJobsDone(
  tx: DbTransaction,
  productionOrderId: string,
  userId: string | null,
): Promise<void> {
  const siblingJobs = await tx
    .select({ status: productionJobs.status })
    .from(productionJobs)
    .where(eq(productionJobs.productionOrderId, productionOrderId));
  if (
    siblingJobs.some(
      (siblingJob) => siblingJob.status !== ProductionJobStatus.COMPLETED,
    )
  ) {
    return;
  }

  const [completedProductionOrder] = await tx
    .update(productionOrders)
    .set({ status: ProductionOrderStatus.COMPLETED })
    .where(eq(productionOrders.id, productionOrderId))
    .returning({ ncrId: productionOrders.ncrId });

  await tx.insert(productionOrderLogs).values({
    productionOrderId,
    action: ProductionOrderLogAction.COMPLETED,
    content: 'Tất cả Job đã hoàn thành — tự động đóng LSX.',
    performedBy: userId,
  });

  if (completedProductionOrder?.ncrId) {
    await closeNcrIfProductionOrdersDone(
      tx,
      completedProductionOrder.ncrId,
      userId,
    );
  }
}

export async function countOpenJobOperations(
  db: Database | DbTransaction,
  productionJobId: string,
): Promise<number> {
  const [{ total }] = await db
    .select({ total: count() })
    .from(productionJobOperations)
    .where(
      and(
        eq(productionJobOperations.productionJobId, productionJobId),
        isNull(productionJobOperations.completedDate),
      ),
    );

  return total;
}

export async function recomputeOutsourcedOperationProgress(
  tx: DbTransaction,
  productionJobOperationId: string,
  userId: string | null,
): Promise<string | undefined> {
  const [operation] = await tx
    .select({
      type: productionJobOperations.type,
      productionJobId: productionJobOperations.productionJobId,
      manualClosedAt: productionJobOperations.manualClosedAt,
      completedQuantity: productionJobOperations.completedQuantity,
      itemType: productionJobBomItems.itemType,
      plannedQuantity: productionJobBomItems.plannedQuantity,
    })
    .from(productionJobOperations)
    .innerJoin(
      productionJobBomItems,
      eq(
        productionJobBomItems.id,
        productionJobOperations.productionJobBomItemId,
      ),
    )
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

  const isCompleted = receivedQuantity >= operation.plannedQuantity;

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

  await tx
    .update(productionJobOperations)
    .set({
      completedDate: operation.manualClosedAt
        ? undefined
        : isCompleted
          ? vnToday()
          : null,
      lastReportedAt: new Date(),
    })
    .where(eq(productionJobOperations.id, productionJobOperationId));

  return operation.productionJobId;
}

export interface NgAllowance {
  allowedNgPercent: number | null;
  allowedNgQuantity: number | null;
}

export function getAllowedNgQuantity(
  allowance: NgAllowance | undefined,
  plannedQuantity: number,
): number | null {
  if (allowance?.allowedNgPercent != null) {
    return roundDecimal((plannedQuantity * allowance.allowedNgPercent) / 100);
  }

  return allowance?.allowedNgQuantity ?? null;
}

export async function getOperationInputQuantities(
  executor: Database | DbTransaction,
  job: { id: string; ngPercent: number },
): Promise<Map<string, number>> {
  const [nodes, operations] = await Promise.all([
    executor
      .select({
        id: productionJobBomItems.id,
        quantity: productionJobBomItems.quantity,
        plannedQuantity: productionJobBomItems.plannedQuantity,
        unitType: units.type,
      })
      .from(productionJobBomItems)
      .leftJoin(items, eq(items.id, productionJobBomItems.itemId))
      .leftJoin(units, eq(units.id, items.unitId))
      .where(eq(productionJobBomItems.productionJobId, job.id)),
    executor
      .select({
        id: productionJobOperations.id,
        productionJobBomItemId: productionJobOperations.productionJobBomItemId,
        successorId: productionJobOperations.successorId,
        completedQuantity: productionJobOperations.completedQuantity,
      })
      .from(productionJobOperations)
      .where(eq(productionJobOperations.productionJobId, job.id)),
  ]);

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const predecessorsBySuccessorId = groupBy(
    operations.filter((operation) => operation.successorId),
    (operation) => operation.successorId,
  );

  return new Map(
    operations.map((operation) => {
      const node = nodeById.get(operation.productionJobBomItemId)!;
      const startQuantity = plannedSupplyQuantity(
        node.plannedQuantity,
        job.ngPercent,
        null,
        node.unitType ?? UnitType.QUANTITY,
      );
      const predecessorQuantities = (
        predecessorsBySuccessorId.get(operation.id) ?? []
      ).map((predecessor) => {
        const predecessorNode = nodeById.get(
          predecessor.productionJobBomItemId,
        )!;

        if (predecessorNode.id === node.id) {
          return predecessor.completedQuantity;
        }

        return Math.floor(
          roundDecimal(
            predecessor.completedQuantity / predecessorNode.quantity,
            6,
          ),
        );
      });

      return [operation.id, Math.min(startQuantity, ...predecessorQuantities)];
    }),
  );
}

export const ncrCoveredNgQuantity =
  sql<number>`${ncrs.ngQty} - CASE WHEN ${ncrs.approvedAt} IS NOT NULL THEN ${ncrs.specialAcceptQty} ELSE 0 END - ${ncrs.returnedQty}`.mapWith(
    Number,
  );

export function assertJobInProgress(status: ProductionJobStatus): void {
  if (status === ProductionJobStatus.SUSPENDED) {
    throw new AppException(ErrorCode.E378, HttpStatus.CONFLICT);
  }

  if (status !== ProductionJobStatus.IN_PROGRESS) {
    throw new AppException(ErrorCode.E087, HttpStatus.CONFLICT);
  }
}
