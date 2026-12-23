import { HttpStatus } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';

import { ErrorCode } from '../../constants/error-code.constant.js';
import type { DbTransaction } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  QualityEvidenceKind,
  qualityInspectionEvidences,
  QualityInspectionOriginType,
  QualityInspectionStatus,
  QualityInspectionType,
  qualityInspections,
  supplierReturns,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { syncReceiptIqcStatus } from '../inventory-receipts/inventory-receipts.write.js';
import { syncJobStatus } from '../production-jobs/production-job-status.js';

export async function completeIqcAfterSupplierReturn(
  tx: DbTransaction,
  iqcId: string,
  userId: string,
): Promise<void> {
  const inspection = await tx.query.qualityInspections.findFirst({
    columns: {
      status: true,
      productionJobId: true,
      originType: true,
      originId: true,
    },
    where: { inspectionType: QualityInspectionType.IQC, id: iqcId },
  });

  if (!inspection) {
    throw new AppException(ErrorCode.E138, HttpStatus.NOT_FOUND);
  }

  if (inspection.status !== QualityInspectionStatus.IN_PROGRESS) {
    throw new AppException(ErrorCode.E164, HttpStatus.CONFLICT);
  }

  const completed = await tx
    .update(qualityInspections)
    .set({ status: QualityInspectionStatus.COMPLETED })
    .where(
      and(
        eq(qualityInspections.id, iqcId),
        eq(qualityInspections.status, QualityInspectionStatus.IN_PROGRESS),
      ),
    )
    .returning({ id: qualityInspections.id });
  if (!completed.length) {
    throw new AppException(ErrorCode.E164, HttpStatus.CONFLICT);
  }

  await syncReceiptIqcStatus(tx, inspection);

  if (inspection.productionJobId) {
    await syncJobStatus(tx, inspection.productionJobId, userId);
  }
}

export async function linkQcFiles(
  tx: DbTransaction,
  qualityInspectionResultId: string,
  kind: QualityEvidenceKind,
  fileIds: string[],
): Promise<void> {
  if (!fileIds.length) {
    return;
  }

  await tx.insert(qualityInspectionEvidences).values(
    fileIds.map((fileId) => ({
      qualityInspectionResultId,
      fileId,
      kind,
    })),
  );
}

export async function cancelReceiptInspections(
  tx: DbTransaction,
  receiptId: string,
): Promise<void> {
  const [postedReturn] = await tx
    .select({ id: supplierReturns.id })
    .from(supplierReturns)
    .where(
      and(
        eq(supplierReturns.inventoryReceiptId, receiptId),
        eq(supplierReturns.status, InventoryDocumentStatus.POSTED),
      ),
    )
    .limit(1);
  if (postedReturn) {
    throw new AppException(ErrorCode.E290, HttpStatus.CONFLICT);
  }

  await tx
    .update(supplierReturns)
    .set({ status: InventoryDocumentStatus.CANCELLED })
    .where(
      and(
        eq(supplierReturns.inventoryReceiptId, receiptId),
        eq(supplierReturns.status, InventoryDocumentStatus.DRAFT),
      ),
    );

  await tx
    .update(qualityInspections)
    .set({ status: QualityInspectionStatus.CANCELLED })
    .where(
      and(
        eq(qualityInspections.inspectionType, QualityInspectionType.IQC),
        eq(
          qualityInspections.originType,
          QualityInspectionOriginType.INVENTORY_RECEIPT,
        ),
        eq(qualityInspections.originId, receiptId),
      ),
    );
}
