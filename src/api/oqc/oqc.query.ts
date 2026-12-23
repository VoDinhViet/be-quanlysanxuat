import { and, desc, eq, isNull, ne, or, sql } from 'drizzle-orm';

import { roundDecimal } from '../../common/utils/decimal.js';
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
  productionJobOperations,
  productionJobs,
  QualityInspectionStatus,
  QualityInspectionType,
  qualityInspections,
} from '../../database/schemas/index.js';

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

export async function getJobLastStep(
  db: Database | DbTransaction,
  productionJobId: string,
) {
  const [lastStep] = await db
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

  return lastStep;
}

export async function getOqcRequestableQuantity(
  db: Database | DbTransaction,
  productionJobId: string,
): Promise<number> {
  const lastStep = await getJobLastStep(db, productionJobId);
  if (!lastStep?.operationId) {
    return 0;
  }

  const inspected = await getInspectedQuantityByOperationId(
    db,
    lastStep.operationId,
  );

  const remaining = roundDecimal((lastStep.completedQuantity ?? 0) - inspected);
  return Math.max(remaining, 0);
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
  lastStepInspectedCount: number;
  hasFinishedGoodStep: boolean;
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
      lastStepInspectedCount:
        sql<number>`count(${qualityInspections.id}) filter (where ${productionJobBomItems.itemType} = 'FG' and ${qualityInspections.inspectionType} = 'OQC' and ${qualityInspections.status} = 'COMPLETED' and ${qualityInspections.disposition} is distinct from ${OqcDisposition.SCRAP})`.mapWith(
          Number,
        ),
      hasFinishedGoodStep: sql<boolean>`bool_or(${productionJobBomItems.itemType} = 'FG')`,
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
    lastStepInspectedCount: row?.lastStepInspectedCount ?? 0,
    hasFinishedGoodStep: row?.hasFinishedGoodStep ?? false,
  };
}

export async function generateOqcCode(
  tx: DbTransaction,
  inspectionDate: Date,
): Promise<string> {
  const year = vnZone(inspectionDate).getFullYear();

  return generateDocumentCode(tx, DocumentType.OQC, year);
}
