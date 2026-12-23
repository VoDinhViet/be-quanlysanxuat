import { and, eq, isNotNull, sql } from 'drizzle-orm';

import { groupBy } from '../../common/utils/array.js';
import { roundDecimal } from '../../common/utils/decimal.js';
import type { DbTransaction } from '../../database/database.type.js';
import {
  inventoryReceiptItems,
  inventoryReceipts,
  InventoryDocumentStatus,
  InventoryReceiptType,
  NcrOriginType,
  ncrs,
  NcrStatus,
  productionJobBomItems,
  productionJobLogs,
  ProductionJobLogAction,
  productionJobOperations,
  productionJobs,
  ProductionJobStatus,
  ProductionOrderLogAction,
  productionOrderLogs,
  ProductionOrderNcrAction,
  productionOrders,
  ProductionOrderStatus,
} from '../../database/schemas/index.js';
import { createProductionReceiptForJob } from '../inventory-receipts/production-receipts.write.js';
import { getNcrTransferredQtyByJobId } from '../ncrs/ncrs.query.js';
import { closeNcrIfProductionOrdersDone } from '../ncrs/ncrs.write.js';
import {
  getInspectedQuantityByOperationId,
  getJobLastStep,
  getJobQcCoverage,
  getReceivableOqcQuantitiesByJobId,
} from '../oqc/oqc.query.js';
import { hasPendingGoods } from './production-job-pending-goods.query.js';
import {
  countOpenJobOperations,
  countOpenOperations,
  getAllowedNgQuantityByPercent,
  ncrCoveredNgQuantity,
} from './production-jobs.query.js';

export type JobStatusFacts = {
  status: ProductionJobStatus;
  hasLastStep: boolean;
  openFinishedGoodStepCount: number;
  lastStepCompletedQuantity: number;
  isSubAssemblyRemake: boolean;
  openOperationCount: number;
  inspectionCount: number;
  openInspectionCount: number;
  uninspectedQuantity: number;
  hasUndecidedNcr: boolean;
  hasUncoveredNg: boolean;
  hasPendingGoods: boolean;
  receivedQuantity: number;
  ncrTransferredQuantity: number;
  requiredReceiptQuantity: number;
  isLastStepBelowPlan: boolean;
};

export function nextJobStatus(
  facts: JobStatusFacts,
): ProductionJobStatus | null {
  const shouldSuspend = facts.hasUndecidedNcr || facts.hasUncoveredNg;
  const isQcCovered =
    facts.inspectionCount > 0 &&
    facts.openInspectionCount === 0 &&
    facts.openOperationCount === 0 &&
    facts.uninspectedQuantity <= 0 &&
    !facts.hasPendingGoods;

  if (facts.status === ProductionJobStatus.SUSPENDED) {
    return shouldSuspend ? null : ProductionJobStatus.IN_PROGRESS;
  }

  if (facts.status === ProductionJobStatus.IN_PROGRESS) {
    const isFinishedGoodDone =
      facts.hasLastStep && facts.openFinishedGoodStepCount === 0;

    if (isFinishedGoodDone) {
      return facts.isSubAssemblyRemake || facts.lastStepCompletedQuantity === 0
        ? ProductionJobStatus.COMPLETED
        : ProductionJobStatus.WAITING_QC;
    }
    if (isQcCovered) {
      return ProductionJobStatus.WAITING_DELIVERY;
    }

    return shouldSuspend ? ProductionJobStatus.SUSPENDED : null;
  }

  if (facts.status === ProductionJobStatus.WAITING_QC) {
    return isQcCovered ? ProductionJobStatus.WAITING_DELIVERY : null;
  }

  if (facts.status === ProductionJobStatus.WAITING_DELIVERY) {
    const accountedQuantity = roundDecimal(
      facts.receivedQuantity + facts.ncrTransferredQuantity,
    );

    return accountedQuantity >= facts.requiredReceiptQuantity
      ? ProductionJobStatus.COMPLETED
      : null;
  }

  return null;
}

export async function syncJobStatus(
  tx: DbTransaction,
  productionJobId: string,
  userId: string | null,
): Promise<void> {
  const job = await lockJob(tx, productionJobId);
  if (!job) {
    return;
  }

  let status = job.status;
  const visited = new Set<ProductionJobStatus>();

  while (!visited.has(status)) {
    visited.add(status);

    const facts = await getJobStatusFacts(tx, { ...job, status });
    const nextStatus = nextJobStatus(facts);
    if (!nextStatus) {
      return;
    }

    await applyJobStatus(tx, job, facts, nextStatus, userId);
    status = nextStatus;
  }
}

async function lockJob(tx: DbTransaction, productionJobId: string) {
  const [job] = await tx
    .select({
      id: productionJobs.id,
      status: productionJobs.status,
      quantity: productionJobs.quantity,
      ngPercent: productionJobs.ngPercent,
      usesNgThreshold: productionJobs.usesNgThreshold,
      productionOrderId: productionJobs.productionOrderId,
    })
    .from(productionJobs)
    .where(eq(productionJobs.id, productionJobId))
    .for('no key update');

  return job;
}

type LockedJob = NonNullable<Awaited<ReturnType<typeof lockJob>>>;

async function getJobStatusFacts(
  tx: DbTransaction,
  job: LockedJob,
): Promise<JobStatusFacts> {
  const lastStep = await getJobLastStep(tx, job.id);
  const lastStepId = lastStep?.operationId ?? null;
  const lastStepCompletedQuantity = lastStep?.completedQuantity ?? 0;
  const coverage = await getJobQcCoverage(tx, job.id);
  const inspectedQuantity = lastStepId
    ? await getInspectedQuantityByOperationId(tx, lastStepId)
    : 0;
  const suspension = await getSuspensionFacts(tx, job);

  let requiredReceiptQuantity = job.quantity;
  if (lastStepId && job.usesNgThreshold) {
    requiredReceiptQuantity = Math.min(
      lastStepCompletedQuantity,
      inspectedQuantity,
    );
  } else if (lastStep?.manualClosedAt) {
    requiredReceiptQuantity = lastStepCompletedQuantity;
  }

  return {
    status: job.status,
    hasLastStep: lastStepId !== null,
    openFinishedGoodStepCount: await countOpenOperations(tx, job.id, true),
    lastStepCompletedQuantity,
    isSubAssemblyRemake: await isSubAssemblyRemakeJob(tx, job),
    openOperationCount: await countOpenJobOperations(tx, job.id),
    inspectionCount: coverage.total,
    openInspectionCount: coverage.open,
    uninspectedQuantity: lastStepId
      ? roundDecimal(lastStepCompletedQuantity - inspectedQuantity)
      : 0,
    ...suspension,
    hasPendingGoods: job.usesNgThreshold && (await hasPendingGoods(tx, job.id)),
    receivedQuantity: await getReceivedQuantity(tx, job.id),
    ncrTransferredQuantity: await getNcrTransferredQtyByJobId(tx, job.id),
    requiredReceiptQuantity,
    isLastStepBelowPlan:
      roundDecimal(lastStepCompletedQuantity) < roundDecimal(job.quantity),
  };
}

async function isSubAssemblyRemakeJob(
  tx: DbTransaction,
  job: LockedJob,
): Promise<boolean> {
  const [productionOrder] = await tx
    .select({
      ncrAction: productionOrders.ncrAction,
      ncrOriginType: ncrs.originType,
    })
    .from(productionOrders)
    .leftJoin(ncrs, eq(ncrs.id, productionOrders.ncrId))
    .where(eq(productionOrders.id, job.productionOrderId));

  return (
    productionOrder?.ncrAction === ProductionOrderNcrAction.REMAKE &&
    productionOrder.ncrOriginType === NcrOriginType.OPERATION
  );
}

async function getReceivedQuantity(
  tx: DbTransaction,
  productionJobId: string,
): Promise<number> {
  const [posted] = await tx
    .select({
      total:
        sql<number>`coalesce(sum(${inventoryReceiptItems.quantity}), 0)`.mapWith(
          Number,
        ),
    })
    .from(inventoryReceiptItems)
    .innerJoin(
      inventoryReceipts,
      eq(inventoryReceipts.id, inventoryReceiptItems.receiptId),
    )
    .where(
      and(
        eq(inventoryReceipts.productionJobId, productionJobId),
        eq(inventoryReceipts.receiptType, InventoryReceiptType.PRODUCTION),
        eq(inventoryReceipts.status, InventoryDocumentStatus.POSTED),
      ),
    );

  return posted?.total ?? 0;
}

async function getSuspensionFacts(
  tx: DbTransaction,
  job: LockedJob,
): Promise<Pick<JobStatusFacts, 'hasUndecidedNcr' | 'hasUncoveredNg'>> {
  const operationNcrs = await tx
    .select({
      productionJobOperationId: ncrs.productionJobOperationId,
      status: ncrs.status,
      coveredQty: ncrCoveredNgQuantity,
    })
    .from(ncrs)
    .where(
      and(
        eq(ncrs.productionJobId, job.id),
        isNotNull(ncrs.productionJobOperationId),
      ),
    );

  const undecidedStatuses: NcrStatus[] = [
    NcrStatus.OPEN,
    NcrStatus.PENDING_APPROVAL,
    NcrStatus.REJECTED,
  ];
  const hasUndecidedNcr = operationNcrs.some((ncr) =>
    undecidedStatuses.includes(ncr.status),
  );

  if (!job.usesNgThreshold) {
    return { hasUndecidedNcr, hasUncoveredNg: false };
  }

  const coveredNgQuantityByOperationId = new Map<string, number>();
  for (const ncr of operationNcrs) {
    const operationId = ncr.productionJobOperationId!;
    coveredNgQuantityByOperationId.set(
      operationId,
      (coveredNgQuantityByOperationId.get(operationId) ?? 0) + ncr.coveredQty,
    );
  }

  const operations = await tx
    .select({
      id: productionJobOperations.id,
      productionJobBomItemId: productionJobOperations.productionJobBomItemId,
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
    .where(eq(productionJobOperations.productionJobId, job.id));

  const hasUncoveredNg = [
    ...groupBy(operations, (operation) => operation.productionJobBomItemId),
  ].some(([, nodeOperations]) => {
    const allowedQuantity = getAllowedNgQuantityByPercent(
      job.ngPercent,
      nodeOperations[0].plannedQuantity,
    );
    const nodeNgQuantity = roundDecimal(
      nodeOperations.reduce(
        (total, operation) => total + operation.rejectedQuantity,
        0,
      ),
    );

    return (
      nodeNgQuantity > allowedQuantity &&
      nodeOperations.some(
        (operation) =>
          roundDecimal(operation.rejectedQuantity) >
          roundDecimal(coveredNgQuantityByOperationId.get(operation.id) ?? 0),
      )
    );
  });

  return { hasUndecidedNcr, hasUncoveredNg };
}

async function applyJobStatus(
  tx: DbTransaction,
  job: LockedJob,
  facts: JobStatusFacts,
  nextStatus: ProductionJobStatus,
  userId: string | null,
): Promise<void> {
  const isReceiptCompletion =
    facts.status === ProductionJobStatus.WAITING_DELIVERY;
  const completion = {
    completedAt: new Date(),
    ...(isReceiptCompletion && { completedBy: userId }),
  };

  await tx
    .update(productionJobs)
    .set({
      status: nextStatus,
      ...(nextStatus === ProductionJobStatus.COMPLETED && completion),
    })
    .where(eq(productionJobs.id, job.id));

  await tx.insert(productionJobLogs).values({
    productionJobId: job.id,
    ...getJobStatusLog(facts, nextStatus, userId),
  });

  if (nextStatus === ProductionJobStatus.WAITING_DELIVERY) {
    const receivableQuantities = facts.hasLastStep
      ? await getReceivableOqcQuantitiesByJobId(tx, job.id)
      : undefined;
    await createProductionReceiptForJob(
      tx,
      job.id,
      userId,
      receivableQuantities,
    );
  }

  if (nextStatus === ProductionJobStatus.COMPLETED) {
    await completeProductionOrderIfJobsDone(
      tx,
      job.productionOrderId,
      isReceiptCompletion ? userId : null,
    );
  }
}

async function completeProductionOrderIfJobsDone(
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
    const originalJobId = await closeNcrIfProductionOrdersDone(
      tx,
      completedProductionOrder.ncrId,
      userId,
    );
    if (originalJobId) {
      await syncJobStatus(tx, originalJobId, userId);
    }
  }
}

function getJobStatusLog(
  facts: JobStatusFacts,
  nextStatus: ProductionJobStatus,
  userId: string | null,
): {
  action: ProductionJobLogAction;
  content: string;
  performedBy: string | null;
} {
  if (nextStatus === ProductionJobStatus.SUSPENDED) {
    return {
      action: ProductionJobLogAction.SUSPENDED,
      content: 'NG vượt mức hoặc NCR công đoạn chưa quyết — Job bị treo',
      performedBy: userId,
    };
  }
  if (nextStatus === ProductionJobStatus.IN_PROGRESS) {
    return {
      action: ProductionJobLogAction.RESUMED,
      content: 'NCR công đoạn đã quyết — Job chạy tiếp',
      performedBy: userId,
    };
  }
  if (nextStatus === ProductionJobStatus.WAITING_QC) {
    return {
      action: ProductionJobLogAction.WAITING_QC,
      content:
        'Hoàn thành toàn bộ công đoạn thành phẩm — chuyển sang Yêu cầu QC',
      performedBy: null,
    };
  }
  if (nextStatus === ProductionJobStatus.WAITING_DELIVERY) {
    return {
      action: ProductionJobLogAction.WAITING_DELIVERY,
      content: 'Đã qua toàn bộ QC — chuyển sang chờ giao hàng',
      performedBy: null,
    };
  }

  const action = ProductionJobLogAction.COMPLETED;

  if (facts.status === ProductionJobStatus.WAITING_DELIVERY) {
    return {
      action,
      content: facts.isLastStepBelowPlan
        ? 'Đã nhập kho đủ SL đạt của công đoạn cuối — hoàn thành Job'
        : 'Đã nhập kho đủ SL kế hoạch — hoàn thành Job',
      performedBy: userId,
    };
  }
  if (facts.isSubAssemblyRemake) {
    return {
      action,
      content: 'Hoàn thành Job làm mới cụm — cụm đã trả về Job gốc',
      performedBy: null,
    };
  }

  return {
    action,
    content:
      'Công đoạn cuối đóng với SL đạt 0 — hoàn thành Job, không có thành phẩm',
    performedBy: null,
  };
}
