import { and, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';

import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import type { QualityQuantities } from '../../common/utils/quality-quantities.js';
import { vnZone } from '../../common/utils/time.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  OqcDisposition,
  productionJobBomItems,
  ProductionJobBomItemType,
  ProductionJobLogAction,
  productionJobLogs,
  productionJobOperations,
  productionJobs,
  ProductionJobStatus,
  QualityInspectionStatus,
  QualityInspectionType,
  qualityInspections,
} from '../../database/schemas/index.js';
import { createProductionReceiptForJob } from '../inventory-receipts/inventory-receipts.write.js';
import { countPendingJobOperations } from '../production-jobs/production-jobs.query.js';

const notScrapped = or(
  isNull(qualityInspections.disposition),
  ne(qualityInspections.disposition, OqcDisposition.SCRAP),
);

const notNcrReinspection = isNull(qualityInspections.ncrId);

export async function getInspectedQuantityByOperationId(
  db: Database | DbTransaction,
  productionJobOperationId: string,
): Promise<number> {
  const [inspectedTotal] = await db
    .select({
      total:
        sql<number>`coalesce(sum(${qualityInspections.quantity}), 0)`.mapWith(
          Number,
        ),
    })
    .from(qualityInspections)
    .where(
      and(
        eq(qualityInspections.inspectionType, QualityInspectionType.OQC),
        eq(
          qualityInspections.productionJobOperationId,
          productionJobOperationId,
        ),
        notScrapped,
        notNcrReinspection,
      ),
    );

  return inspectedTotal?.total ?? 0;
}

export async function getInspectedQuantityByBomItemId(
  db: Database | DbTransaction,
  productionJobBomItemId: string,
): Promise<number> {
  const [inspectedTotal] = await db
    .select({
      total:
        sql<number>`coalesce(sum(${qualityInspections.quantity}), 0)`.mapWith(
          Number,
        ),
    })
    .from(qualityInspections)
    .innerJoin(
      productionJobOperations,
      eq(
        productionJobOperations.id,
        qualityInspections.productionJobOperationId,
      ),
    )
    .where(
      and(
        eq(qualityInspections.inspectionType, QualityInspectionType.OQC),
        eq(
          productionJobOperations.productionJobBomItemId,
          productionJobBomItemId,
        ),
        notScrapped,
        notNcrReinspection,
      ),
    );

  return inspectedTotal?.total ?? 0;
}

export async function getJobFinalOperation(
  db: Database | DbTransaction,
  productionJobId: string,
) {
  const [finalOperation] = await db
    .select({
      jobStatus: productionJobs.status,
      operationId: productionJobOperations.id,
      completedQuantity: productionJobOperations.completedQuantity,
      manualClosedAt: productionJobOperations.manualClosedAt,
      bomItemId: productionJobBomItems.id,
      itemId: productionJobBomItems.itemId,
      plannedQuantity: productionJobBomItems.plannedQuantity,
    })
    .from(productionJobs)
    .leftJoin(
      productionJobBomItems,
      and(
        eq(productionJobBomItems.productionJobId, productionJobs.id),
        eq(productionJobBomItems.itemType, ProductionJobBomItemType.FG),
      ),
    )
    .leftJoin(
      productionJobOperations,
      eq(
        productionJobOperations.productionJobBomItemId,
        productionJobBomItems.id,
      ),
    )
    .where(eq(productionJobs.id, productionJobId))
    .orderBy(desc(productionJobOperations.sortOrder))
    .limit(1);

  return finalOperation;
}

export async function getOqcRequestableQuantity(
  db: Database | DbTransaction,
  productionJobId: string,
): Promise<number> {
  const finalOperation = await getJobFinalOperation(db, productionJobId);
  if (!finalOperation?.operationId) {
    return 0;
  }

  const inspected = await getInspectedQuantityByOperationId(
    db,
    finalOperation.operationId,
  );

  return Math.max(0, (finalOperation.completedQuantity ?? 0) - inspected);
}

export async function getReceivableOqcQuantitiesByJobId(
  db: Database | DbTransaction,
  productionJobId: string,
): Promise<QualityQuantities> {
  const [row] = await db
    .select({
      okQty:
        sql<number>`coalesce(sum(coalesce(${qualityInspections.okQty}, ${qualityInspections.quantity})), 0)`.mapWith(
          Number,
        ),
      ngQty:
        sql<number>`coalesce(sum(${qualityInspections.ngQty}) filter (where ${qualityInspections.disposition} = ${OqcDisposition.ACCEPT}), 0)`.mapWith(
          Number,
        ),
    })
    .from(qualityInspections)
    .where(
      and(
        eq(qualityInspections.inspectionType, QualityInspectionType.OQC),
        eq(qualityInspections.productionJobId, productionJobId),
        eq(qualityInspections.status, QualityInspectionStatus.COMPLETED),
        notScrapped,
      ),
    );

  return {
    okQty: row?.okQty ?? 0,
    ngQty: row?.ngQty ?? 0,
  };
}

export async function getJobQcCoverage(
  db: Database | DbTransaction,
  productionJobId: string,
): Promise<{
  total: number;
  open: number;
  openIqc: number;
  finalCompleted: number;
  hasFinalAssembly: boolean;
}> {
  const [row] = await db
    .select({
      total:
        sql<number>`count(${qualityInspections.id}) filter (where ${qualityInspections.disposition} is distinct from ${OqcDisposition.SCRAP})`.mapWith(
          Number,
        ),
      open: sql<number>`count(${qualityInspections.id}) filter (where ${qualityInspections.status} <> 'COMPLETED')`.mapWith(
        Number,
      ),
      openIqc:
        sql<number>`count(${qualityInspections.id}) filter (where ${qualityInspections.status} <> 'COMPLETED' and ${qualityInspections.inspectionType} = 'IQC')`.mapWith(
          Number,
        ),
      finalCompleted:
        sql<number>`count(${qualityInspections.id}) filter (where ${productionJobBomItems.itemType} = 'FG' and ${qualityInspections.inspectionType} = 'OQC' and ${qualityInspections.status} = 'COMPLETED' and ${qualityInspections.disposition} is distinct from ${OqcDisposition.SCRAP})`.mapWith(
          Number,
        ),
      hasFinalAssembly: sql<boolean>`bool_or(${productionJobBomItems.itemType} = 'FG')`,
    })
    .from(productionJobOperations)
    .innerJoin(
      productionJobBomItems,
      eq(
        productionJobBomItems.id,
        productionJobOperations.productionJobBomItemId,
      ),
    )
    .leftJoin(
      qualityInspections,
      eq(
        qualityInspections.productionJobOperationId,
        productionJobOperations.id,
      ),
    )
    .where(eq(productionJobOperations.productionJobId, productionJobId));

  return {
    total: row?.total ?? 0,
    open: row?.open ?? 0,
    openIqc: row?.openIqc ?? 0,
    finalCompleted: row?.finalCompleted ?? 0,
    hasFinalAssembly: row?.hasFinalAssembly ?? false,
  };
}

export async function closeJobIfQcCovered(
  tx: DbTransaction,
  productionJobId: string,
  userId: string,
): Promise<void> {
  const [coverage, pendingOperations, finalOperation] = await Promise.all([
    getJobQcCoverage(tx, productionJobId),
    countPendingJobOperations(tx, productionJobId),
    getJobFinalOperation(tx, productionJobId),
  ]);

  if (
    coverage.total === 0 ||
    coverage.open > 0 ||
    pendingOperations > 0 ||
    !(await isFinalQuantityInspected(tx, finalOperation))
  ) {
    return;
  }

  const [closedJob] = await tx
    .update(productionJobs)
    .set({ status: ProductionJobStatus.WAITING_DELIVERY })
    .where(
      and(
        eq(productionJobs.id, productionJobId),
        inArray(productionJobs.status, [
          ProductionJobStatus.IN_PROGRESS,
          ProductionJobStatus.WAITING_QC,
        ]),
      ),
    )
    .returning({ id: productionJobs.id });

  if (!closedJob) {
    return;
  }

  await tx.insert(productionJobLogs).values({
    productionJobId,
    action: ProductionJobLogAction.WAITING_DELIVERY,
    content: 'Đã qua toàn bộ QC — chuyển sang chờ giao hàng',
    performedBy: null,
  });

  let receivableQuantities: QualityQuantities | undefined;
  if (finalOperation?.operationId) {
    receivableQuantities = await getReceivableOqcQuantitiesByJobId(
      tx,
      productionJobId,
    );
  }
  await createProductionReceiptForJob(
    tx,
    productionJobId,
    userId,
    receivableQuantities,
  );
}

async function isFinalQuantityInspected(
  tx: DbTransaction,
  finalOperation: Awaited<ReturnType<typeof getJobFinalOperation>>,
): Promise<boolean> {
  if (!finalOperation?.operationId) {
    return true;
  }

  const inspected = await getInspectedQuantityByOperationId(
    tx,
    finalOperation.operationId,
  );

  return inspected >= (finalOperation.completedQuantity ?? 0);
}

export async function generateOqcCode(
  tx: DbTransaction,
  inspectionDate: Date,
): Promise<string> {
  const year = vnZone(inspectionDate).getFullYear();

  return generateDocumentCode(tx, DocumentType.OQC, year);
}
