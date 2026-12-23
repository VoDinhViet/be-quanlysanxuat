import { pgEnum } from 'drizzle-orm/pg-core';

export enum InventoryDocumentStatus {
  DRAFT = 'DRAFT',
  PENDING_IQC = 'PENDING_IQC',
  IQC_COMPLETED = 'IQC_COMPLETED',
  PENDING_RECEIPT = 'PENDING_RECEIPT',
  POSTED = 'POSTED',
  CANCELLED = 'CANCELLED',
}

export const inventoryDocumentStatusEnum = pgEnum('inventory_document_status', [
  InventoryDocumentStatus.DRAFT,
  InventoryDocumentStatus.PENDING_IQC,
  InventoryDocumentStatus.IQC_COMPLETED,
  InventoryDocumentStatus.PENDING_RECEIPT,
  InventoryDocumentStatus.POSTED,
  InventoryDocumentStatus.CANCELLED,
]);
