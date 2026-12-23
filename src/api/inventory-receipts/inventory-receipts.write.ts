import { eq } from 'drizzle-orm';

import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import type { DbTransaction } from '../../database/database.type.js';
import { vnZone } from '../../common/utils/time.js';
import {
  InventoryDocumentStatus,
  inventoryReceipts,
  QualityInspectionOriginType,
} from '../../database/schemas/index.js';
import { areReceiptIqcInspectionsCompleted } from '../iqc/iqc.query.js';

export async function generateReceiptCode(
  tx: DbTransaction,
  receiptDate: Date,
): Promise<string> {
  const year = vnZone(receiptDate).getFullYear();

  return generateDocumentCode(tx, DocumentType.INVENTORY_RECEIPT, year);
}

export const INSPECTION_STATUSES: InventoryDocumentStatus[] = [
  InventoryDocumentStatus.PENDING_IQC,
  InventoryDocumentStatus.IQC_COMPLETED,
];

export const CONFIRMED_RECEIPT_STATUSES = [
  InventoryDocumentStatus.PENDING_IQC,
  InventoryDocumentStatus.IQC_COMPLETED,
  InventoryDocumentStatus.PENDING_RECEIPT,
  InventoryDocumentStatus.POSTED,
];

export async function syncReceiptIqcStatus(
  tx: DbTransaction,
  inspection: {
    originType: QualityInspectionOriginType;
    originId: string | null;
  },
): Promise<void> {
  if (
    inspection.originType !== QualityInspectionOriginType.INVENTORY_RECEIPT ||
    !inspection.originId
  ) {
    return;
  }

  const [inventoryReceipt] = await tx
    .select({ status: inventoryReceipts.status })
    .from(inventoryReceipts)
    .where(eq(inventoryReceipts.id, inspection.originId))
    .for('update');

  if (
    !inventoryReceipt ||
    !INSPECTION_STATUSES.includes(inventoryReceipt.status)
  ) {
    return;
  }

  const nextStatus = (await areReceiptIqcInspectionsCompleted(
    tx,
    inspection.originId,
  ))
    ? InventoryDocumentStatus.IQC_COMPLETED
    : InventoryDocumentStatus.PENDING_IQC;

  if (nextStatus !== inventoryReceipt.status) {
    await tx
      .update(inventoryReceipts)
      .set({ status: nextStatus })
      .where(eq(inventoryReceipts.id, inspection.originId));
  }
}
