import { sql } from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';

import type { DbTransaction } from '../../database/database.type.js';
import {
  inventoryAdjustments,
  inventoryIssues,
  inventoryReceipts,
  inventoryRequisitions,
  items,
  ncrs,
  orders,
  outboundOrders,
  outsourcingOrders,
  outsourcingReceipts,
  paymentRequests,
  productionOrders,
  purchaseOrders,
  purchaseQuotations,
  purchaseRequests,
  qualityInspections,
  supplierReturns,
  users,
} from '../../database/schemas/index.js';

export enum DocumentType {
  ITEM_FG = 'ITEM_FG',
  PURCHASE_REQUEST = 'PURCHASE_REQUEST',
  OQC = 'OQC',
  IQC = 'IQC',
  NCR = 'NCR',
  INVENTORY_RECEIPT = 'INVENTORY_RECEIPT',
  INVENTORY_ISSUE = 'INVENTORY_ISSUE',
  INVENTORY_ADJUSTMENT = 'INVENTORY_ADJUSTMENT',
  INVENTORY_REQUISITION = 'INVENTORY_REQUISITION',
  PURCHASE_QUOTATION = 'PURCHASE_QUOTATION',
  PURCHASE_ORDER = 'PURCHASE_ORDER',
  OUTSOURCING_ORDER = 'OUTSOURCING_ORDER',
  OUTSOURCING_RECEIPT = 'OUTSOURCING_RECEIPT',
  USER = 'USER',
  ORDER = 'ORDER',
  PRODUCTION_ORDER = 'PRODUCTION_ORDER',
  OUTBOUND_ORDER = 'OUTBOUND_ORDER',
  SUPPLIER_RETURN = 'SUPPLIER_RETURN',
  PAYMENT_REQUEST = 'PAYMENT_REQUEST',
}

interface DocumentCodeSource {
  table: PgTable;
  column: AnyPgColumn;
  prefix: (year: number) => string;
  padLength: number;
}

const DOCUMENT_CODE_SOURCES: Record<DocumentType, DocumentCodeSource> = {
  [DocumentType.ITEM_FG]: {
    table: items,
    column: items.code,
    prefix: () => 'SP',
    padLength: 4,
  },
  [DocumentType.PURCHASE_REQUEST]: {
    table: purchaseRequests,
    column: purchaseRequests.code,
    prefix: () => 'PR-',
    padLength: 5,
  },
  [DocumentType.OQC]: {
    table: qualityInspections,
    column: qualityInspections.inspectionNo,
    prefix: (year) => `OQC-${year}-`,
    padLength: 5,
  },
  [DocumentType.IQC]: {
    table: qualityInspections,
    column: qualityInspections.inspectionNo,
    prefix: (year) => `IQC-${year}-`,
    padLength: 5,
  },
  [DocumentType.NCR]: {
    table: ncrs,
    column: ncrs.code,
    prefix: (year) => `NCR-${year}-`,
    padLength: 5,
  },
  [DocumentType.INVENTORY_RECEIPT]: {
    table: inventoryReceipts,
    column: inventoryReceipts.code,
    prefix: (year) => `PNK-${year}-`,
    padLength: 5,
  },
  [DocumentType.INVENTORY_ISSUE]: {
    table: inventoryIssues,
    column: inventoryIssues.code,
    prefix: (year) => `PXK-${year}-`,
    padLength: 5,
  },
  [DocumentType.INVENTORY_ADJUSTMENT]: {
    table: inventoryAdjustments,
    column: inventoryAdjustments.code,
    prefix: (year) => `PDC-${year}-`,
    padLength: 5,
  },
  [DocumentType.INVENTORY_REQUISITION]: {
    table: inventoryRequisitions,
    column: inventoryRequisitions.code,
    prefix: (year) => `MR-${year}-`,
    padLength: 5,
  },
  [DocumentType.PURCHASE_QUOTATION]: {
    table: purchaseQuotations,
    column: purchaseQuotations.code,
    prefix: () => 'RFQ-',
    padLength: 5,
  },
  [DocumentType.PURCHASE_ORDER]: {
    table: purchaseOrders,
    column: purchaseOrders.code,
    prefix: () => 'DMH-',
    padLength: 5,
  },
  [DocumentType.OUTSOURCING_ORDER]: {
    table: outsourcingOrders,
    column: outsourcingOrders.code,
    prefix: () => 'OS-OUT-',
    padLength: 4,
  },
  [DocumentType.OUTSOURCING_RECEIPT]: {
    table: outsourcingReceipts,
    column: outsourcingReceipts.code,
    prefix: () => 'OS-IN-',
    padLength: 4,
  },
  [DocumentType.USER]: {
    table: users,
    column: users.code,
    prefix: () => 'NV',
    padLength: 4,
  },
  [DocumentType.ORDER]: {
    table: orders,
    column: orders.code,
    prefix: () => 'SO',
    padLength: 4,
  },
  [DocumentType.PRODUCTION_ORDER]: {
    table: productionOrders,
    column: productionOrders.code,
    prefix: () => 'LSX',
    padLength: 4,
  },
  [DocumentType.OUTBOUND_ORDER]: {
    table: outboundOrders,
    column: outboundOrders.code,
    prefix: (dayKey) => `DO-${dayKey}-`,
    padLength: 3,
  },
  [DocumentType.SUPPLIER_RETURN]: {
    table: supplierReturns,
    column: supplierReturns.code,
    prefix: (year) => `PTNCC-${year}-`,
    padLength: 5,
  },
  [DocumentType.PAYMENT_REQUEST]: {
    table: paymentRequests,
    column: paymentRequests.code,
    prefix: () => 'YCTT-',
    padLength: 5,
  },
};

export async function generateDocumentCodes(
  tx: DbTransaction,
  documentType: DocumentType,
  year: number,
  quantity: number,
): Promise<string[]> {
  const { table, column, prefix, padLength } =
    DOCUMENT_CODE_SOURCES[documentType];
  const codePrefix = prefix(year);

  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${codePrefix}))`);

  const codePattern = `^${codePrefix}([0-9]{1,9})$`;
  const [{ lastNumber }] = await tx
    .select({
      lastNumber:
        sql`coalesce(max(substring(${column} from ${codePattern}::text)::int), 0)`.mapWith(
          Number,
        ),
    })
    .from(table);

  return Array.from(
    { length: quantity },
    (_, index) =>
      `${codePrefix}${String(lastNumber + index + 1).padStart(padLength, '0')}`,
  );
}

export async function generateDocumentCode(
  tx: DbTransaction,
  documentType: DocumentType,
  year = 0,
): Promise<string> {
  const [code] = await generateDocumentCodes(tx, documentType, year, 1);

  return code;
}
