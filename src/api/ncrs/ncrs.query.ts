import { and, asc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';

import type { QualityQuantities } from '../../common/utils/quality-quantities.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  ncrs,
  NcrOriginType,
  type NcrSelect,
  OqcDisposition,
  QualityInspectionStatus,
  QualityInspectionType,
  qualityInspections,
  StockQualityStatus,
} from '../../database/schemas/index.js';

const jobQuantityNcrOrigins = [NcrOriginType.OQC, NcrOriginType.RECEIPT];

export async function getNcrTransferredQtyByJobId(
  db: Database | DbTransaction,
  productionJobId: string,
): Promise<number> {
  const [[ngTotal], [reinspectedTotal]] = await Promise.all([
    db
      .select({
        total: sql<number>`coalesce(sum(${ncrs.ngQty}), 0)`.mapWith(Number),
      })
      .from(ncrs)
      .where(
        and(
          eq(ncrs.productionJobId, productionJobId),
          inArray(ncrs.originType, jobQuantityNcrOrigins),
        ),
      ),
    db
      .select({
        total:
          sql<number>`coalesce(sum(${qualityInspections.quantity}), 0)`.mapWith(
            Number,
          ),
      })
      .from(qualityInspections)
      .innerJoin(ncrs, eq(ncrs.id, qualityInspections.ncrId))
      .where(
        and(
          eq(qualityInspections.productionJobId, productionJobId),
          eq(qualityInspections.inspectionType, QualityInspectionType.OQC),
          eq(qualityInspections.status, QualityInspectionStatus.COMPLETED),
          or(
            isNull(qualityInspections.disposition),
            ne(qualityInspections.disposition, OqcDisposition.SCRAP),
          ),
          inArray(ncrs.originType, jobQuantityNcrOrigins),
        ),
      ),
  ]);

  return Math.max(0, (ngTotal?.total ?? 0) - (reinspectedTotal?.total ?? 0));
}

export async function getNcrRequestedReinspectionQty(
  db: Database | DbTransaction,
  ncrId: string,
): Promise<number> {
  const [requestedTotal] = await db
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
        eq(qualityInspections.ncrId, ncrId),
      ),
    );

  return requestedTotal?.total ?? 0;
}

const ncrRefColumns = { id: ncrs.id, code: ncrs.code, status: ncrs.status };

export async function getNcrRefById(
  db: Database | DbTransaction,
  ncrId: string,
) {
  const [ncrRef] = await db
    .select(ncrRefColumns)
    .from(ncrs)
    .where(eq(ncrs.id, ncrId))
    .limit(1);

  return ncrRef ?? null;
}

export async function getReceiptShortageQtyByJobId(
  db: Database | DbTransaction,
  productionJobId: string,
): Promise<QualityQuantities> {
  const [shortage] = await db
    .select({
      okQty:
        sql<number>`coalesce(sum(${ncrs.ngQty}) filter (where ${ncrs.qualityStatus} = ${StockQualityStatus.OK}), 0)`.mapWith(
          Number,
        ),
      ngQty:
        sql<number>`coalesce(sum(${ncrs.ngQty}) filter (where ${ncrs.qualityStatus} = ${StockQualityStatus.NG}), 0)`.mapWith(
          Number,
        ),
    })
    .from(ncrs)
    .where(
      and(
        eq(ncrs.productionJobId, productionJobId),
        eq(ncrs.originType, NcrOriginType.RECEIPT),
      ),
    );

  return shortage;
}

export async function getNcrRefsByQualityInspectionId(
  db: Database | DbTransaction,
  qualityInspectionId: string,
) {
  return db
    .select(ncrRefColumns)
    .from(ncrs)
    .where(eq(ncrs.qualityInspectionId, qualityInspectionId))
    .orderBy(asc(ncrs.createdAt));
}

export async function getNcrTrace(
  db: Database | DbTransaction,
  ncr: Pick<NcrSelect, 'id' | 'qualityInspectionId' | 'parentNcrId'>,
) {
  const oqcRefColumns = {
    id: qualityInspections.id,
    code: qualityInspections.inspectionNo,
    status: qualityInspections.status,
    result: qualityInspections.decision,
    quantity: qualityInspections.quantity,
  };

  const [[sourceInspection], parentNcr, childNcrs, reinspections] =
    await Promise.all([
      ncr.qualityInspectionId
        ? db
            .select(oqcRefColumns)
            .from(qualityInspections)
            .where(eq(qualityInspections.id, ncr.qualityInspectionId))
            .limit(1)
        : Promise.resolve([]),
      ncr.parentNcrId ? getNcrRefById(db, ncr.parentNcrId) : null,
      db
        .select(ncrRefColumns)
        .from(ncrs)
        .where(eq(ncrs.parentNcrId, ncr.id))
        .orderBy(asc(ncrs.createdAt)),
      db
        .select(oqcRefColumns)
        .from(qualityInspections)
        .where(
          and(
            eq(qualityInspections.ncrId, ncr.id),
            eq(qualityInspections.inspectionType, QualityInspectionType.OQC),
          ),
        )
        .orderBy(asc(qualityInspections.createdAt)),
    ]);

  return {
    qualityInspection: sourceInspection ?? null,
    parentNcr,
    childNcrs,
    reinspections,
  };
}
