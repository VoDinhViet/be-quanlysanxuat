import { HttpStatus } from '@nestjs/common';
import { and, count, desc, eq, isNotNull, isNull, ne, sql } from 'drizzle-orm';

import { groupBy } from '../../common/utils/array.js';
import { roundDecimal } from '../../common/utils/decimal.js';
import { plannedSupplyQuantity } from '../../common/utils/supply-quantity.js';
import { vnToday } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  items,
  NcrOriginType,
  ncrs,
  NcrStatus,
  OperationType,
  OutsourcingReceiptStatus,
  outsourcingOrderItems,
  outsourcingReceiptItems,
  outsourcingReceipts,
  productionJobBomItems,
  ProductionJobBomItemType,
  ProductionJobLogAction,
  productionJobLogs,
  productionJobOperations,
  productionJobs,
  ProductionJobStatus,
  ProductionOrderLogAction,
  productionOrderLogs,
  ProductionOrderNcrAction,
  productionOrders,
  ProductionOrderStatus,
  supplierReturns,
  units,
  UnitType,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { closeNcrIfProductionOrdersDone } from '../ncrs/ncrs.write.js';

export async function countPendingOperations(
  executor: Database | DbTransaction,
  productionJobId: string,
  isFinalAssembly: boolean,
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
        isFinalAssembly
          ? eq(productionJobBomItems.itemType, ProductionJobBomItemType.FG)
          : ne(productionJobBomItems.itemType, ProductionJobBomItemType.FG),
        isNull(productionJobOperations.completedDate),
      ),
    );

  return total;
}

export async function closeJobIfFinalAssemblyDone(
  tx: DbTransaction,
  productionJobId: string,
): Promise<void> {
  const pendingFinalAssemblyCount = await countPendingOperations(
    tx,
    productionJobId,
    true,
  );
  if (pendingFinalAssemblyCount > 0) {
    return;
  }

  const [job] = await tx
    .select({
      productionOrderId: productionJobs.productionOrderId,
      ncrAction: productionOrders.ncrAction,
      ncrOriginType: ncrs.originType,
    })
    .from(productionJobs)
    .innerJoin(
      productionOrders,
      eq(productionOrders.id, productionJobs.productionOrderId),
    )
    .leftJoin(ncrs, eq(ncrs.id, productionOrders.ncrId))
    .where(eq(productionJobs.id, productionJobId));
  const isOperationRemake =
    job?.ncrAction === ProductionOrderNcrAction.REMAKE &&
    job.ncrOriginType === NcrOriginType.OPERATION;

  const [finalOperation] = await tx
    .select({
      completedQuantity: productionJobOperations.completedQuantity,
    })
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
        eq(productionJobBomItems.itemType, ProductionJobBomItemType.FG),
      ),
    )
    .orderBy(desc(productionJobOperations.sortOrder))
    .limit(1);
  const hasNoOutput = finalOperation?.completedQuantity === 0;
  const isCompleted = isOperationRemake || hasNoOutput;

  const [closedJob] = await tx
    .update(productionJobs)
    .set(
      isCompleted
        ? { status: ProductionJobStatus.COMPLETED, completedAt: new Date() }
        : { status: ProductionJobStatus.WAITING_QC },
    )
    .where(
      and(
        eq(productionJobs.id, productionJobId),
        eq(productionJobs.status, ProductionJobStatus.IN_PROGRESS),
      ),
    )
    .returning({ id: productionJobs.id });
  if (!closedJob) {
    return;
  }

  let content =
    'Hoàn thành toàn bộ công đoạn thành phẩm — chuyển sang Yêu cầu QC';
  if (isOperationRemake) {
    content = 'Hoàn thành Job làm mới cụm — cụm đã trả về Job gốc';
  } else if (hasNoOutput) {
    content =
      'Công đoạn cuối đóng với SL đạt 0 — hoàn thành Job, không có thành phẩm';
  }

  await tx.insert(productionJobLogs).values({
    productionJobId,
    action: isCompleted
      ? ProductionJobLogAction.COMPLETED
      : ProductionJobLogAction.WAITING_QC,
    content,
    performedBy: null,
  });

  if (isCompleted) {
    await completeProductionOrderIfJobsDone(tx, job.productionOrderId, null);
  }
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

export async function countPendingJobOperations(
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
): Promise<void> {
  const [operation] = await tx
    .select({
      type: productionJobOperations.type,
      productionJobId: productionJobOperations.productionJobId,
      manualClosedAt: productionJobOperations.manualClosedAt,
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
    .for('update');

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

  await tx
    .update(productionJobOperations)
    .set({
      completedQuantity: receivedQuantity,
      completedDate: operation.manualClosedAt
        ? undefined
        : isCompleted
          ? vnToday()
          : null,
      lastReportedAt: new Date(),
    })
    .where(eq(productionJobOperations.id, productionJobOperationId));

  if (isCompleted && operation.itemType === ProductionJobBomItemType.FG) {
    await closeJobIfFinalAssemblyDone(tx, operation.productionJobId);
  }
}

export interface NgAllowance {
  allowedNgPercent: number | null;
  allowedNgQuantity: number | null;
}

export function getAllowedRejectedQuantity(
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

export const ncrCoveredRejectedQuantity =
  sql<number>`${ncrs.ngQty} - CASE WHEN ${ncrs.approvedAt} IS NOT NULL THEN ${ncrs.specialAcceptQty} ELSE 0 END - ${ncrs.returnedQty}`.mapWith(
    Number,
  );

type SuspensionOperation = {
  id: string;
  productionJobBomItemId: string;
  rejectedQuantity: number;
  plannedQuantity: number;
};

function hasUncoveredRejectedQuantity(
  operations: SuspensionOperation[],
  coveredQuantityByOperationId: Map<string, number>,
  ngPercent: number | null,
): boolean {
  return [
    ...groupBy(operations, (operation) => operation.productionJobBomItemId),
  ].some(([, nodeOperations]) => {
    const allowedQuantity = getAllowedRejectedQuantity(
      { allowedNgPercent: ngPercent, allowedNgQuantity: null },
      nodeOperations[0].plannedQuantity,
    );
    const nodeRejectedQuantity = roundDecimal(
      nodeOperations.reduce(
        (total, operation) => total + operation.rejectedQuantity,
        0,
      ),
    );

    return (
      allowedQuantity !== null &&
      nodeRejectedQuantity > allowedQuantity &&
      nodeOperations.some(
        (operation) =>
          roundDecimal(operation.rejectedQuantity) >
          roundDecimal(coveredQuantityByOperationId.get(operation.id) ?? 0),
      )
    );
  });
}

export function assertJobInProgress(status: ProductionJobStatus): void {
  if (status === ProductionJobStatus.SUSPENDED) {
    throw new AppException(ErrorCode.E378, HttpStatus.CONFLICT);
  }

  if (status !== ProductionJobStatus.IN_PROGRESS) {
    throw new AppException(ErrorCode.E087, HttpStatus.CONFLICT);
  }
}

export async function syncJobSuspension(
  tx: DbTransaction,
  productionJobId: string,
  performedBy: string | null,
): Promise<void> {
  const [job] = await tx
    .select({
      status: productionJobs.status,
      ngPercent: productionJobs.ngPercent,
      usesNgThreshold: productionJobs.usesNgThreshold,
    })
    .from(productionJobs)
    .where(eq(productionJobs.id, productionJobId));

  if (
    !job ||
    (job.status !== ProductionJobStatus.IN_PROGRESS &&
      job.status !== ProductionJobStatus.SUSPENDED)
  ) {
    return;
  }

  const [operations, operationNcrs] = await Promise.all([
    job.usesNgThreshold
      ? tx
          .select({
            id: productionJobOperations.id,
            productionJobBomItemId:
              productionJobOperations.productionJobBomItemId,
            rejectedQuantity: productionJobOperations.rejectedQuantity,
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
          .where(eq(productionJobOperations.productionJobId, productionJobId))
      : Promise.resolve<SuspensionOperation[]>([]),
    tx
      .select({
        productionJobOperationId: ncrs.productionJobOperationId,
        status: ncrs.status,
        coveredQty: ncrCoveredRejectedQuantity,
      })
      .from(ncrs)
      .where(
        and(
          eq(ncrs.productionJobId, productionJobId),
          isNotNull(ncrs.productionJobOperationId),
        ),
      ),
  ]);

  const undecidedStatuses: NcrStatus[] = [
    NcrStatus.OPEN,
    NcrStatus.PENDING_APPROVAL,
    NcrStatus.REJECTED,
  ];
  const hasUndecidedNcr = operationNcrs.some((ncr) =>
    undecidedStatuses.includes(ncr.status),
  );

  const coveredQuantityByOperationId = new Map<string, number>();
  for (const ncr of operationNcrs) {
    const operationId = ncr.productionJobOperationId!;
    coveredQuantityByOperationId.set(
      operationId,
      (coveredQuantityByOperationId.get(operationId) ?? 0) + ncr.coveredQty,
    );
  }

  const hasUncoveredRejected =
    job.usesNgThreshold &&
    hasUncoveredRejectedQuantity(
      operations,
      coveredQuantityByOperationId,
      job.ngPercent,
    );

  const shouldSuspend = hasUndecidedNcr || hasUncoveredRejected;
  const from = shouldSuspend
    ? ProductionJobStatus.IN_PROGRESS
    : ProductionJobStatus.SUSPENDED;
  const to = shouldSuspend
    ? ProductionJobStatus.SUSPENDED
    : ProductionJobStatus.IN_PROGRESS;

  const [changedJob] = await tx
    .update(productionJobs)
    .set({ status: to })
    .where(
      and(
        eq(productionJobs.id, productionJobId),
        eq(productionJobs.status, from),
      ),
    )
    .returning({ id: productionJobs.id });

  if (changedJob) {
    await tx.insert(productionJobLogs).values({
      productionJobId,
      action: shouldSuspend
        ? ProductionJobLogAction.SUSPENDED
        : ProductionJobLogAction.RESUMED,
      content: shouldSuspend
        ? 'NG vượt mức hoặc NCR công đoạn chưa quyết — Job bị treo'
        : 'NCR công đoạn đã quyết — Job chạy tiếp',
      performedBy,
    });
  }
}
