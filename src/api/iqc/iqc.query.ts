import { and, eq, inArray, ne, notInArray, sql } from 'drizzle-orm';

import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  inventoryReceipts,
  QualityInspectionOriginType,
  QualityInspectionStatus,
  QualityInspectionType,
  qualityInspections,
} from '../../database/schemas/index.js';

export async function hasPendingIqcForItems(
  db: Database | DbTransaction,
  params: { itemIds: string[] },
): Promise<boolean> {
  if (!params.itemIds.length) {
    return false;
  }

  const [pendingInspection] = await db
    .select({ one: sql`1` })
    .from(qualityInspections)
    .innerJoin(
      inventoryReceipts,
      and(
        eq(
          qualityInspections.originType,
          QualityInspectionOriginType.INVENTORY_RECEIPT,
        ),
        eq(qualityInspections.originId, inventoryReceipts.id),
      ),
    )
    .where(
      and(
        eq(qualityInspections.inspectionType, QualityInspectionType.IQC),
        inArray(qualityInspections.itemId, params.itemIds),
        notInArray(qualityInspections.status, [
          QualityInspectionStatus.COMPLETED,
          QualityInspectionStatus.CANCELLED,
        ]),
      ),
    )
    .limit(1);

  return !!pendingInspection;
}

export async function areReceiptIqcInspectionsCompleted(
  tx: DbTransaction,
  receiptId: string,
): Promise<boolean> {
  const inspections = await tx
    .select({ status: qualityInspections.status })
    .from(qualityInspections)
    .where(
      and(
        eq(qualityInspections.inspectionType, QualityInspectionType.IQC),
        eq(
          qualityInspections.originType,
          QualityInspectionOriginType.INVENTORY_RECEIPT,
        ),
        eq(qualityInspections.originId, receiptId),
        ne(qualityInspections.status, QualityInspectionStatus.CANCELLED),
      ),
    );

  return (
    inspections.length > 0 &&
    inspections.every(
      (inspection) => inspection.status === QualityInspectionStatus.COMPLETED,
    )
  );
}
