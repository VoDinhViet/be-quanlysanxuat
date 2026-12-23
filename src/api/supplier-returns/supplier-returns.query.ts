import { and, eq, sql } from 'drizzle-orm';

import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  supplierReturns,
} from '../../database/schemas/index.js';

export async function getReturnedQuantityByReceiptItemId(
  db: Database | DbTransaction,
  inventoryReceiptId: string,
): Promise<Map<string, number>> {
  const returnedLines = await db
    .select({
      inventoryReceiptItemId: supplierReturns.inventoryReceiptItemId,
      returned: sql<number>`sum(${supplierReturns.quantity})`
        .mapWith(Number)
        .as('returned'),
    })
    .from(supplierReturns)
    .where(
      and(
        eq(supplierReturns.inventoryReceiptId, inventoryReceiptId),
        eq(supplierReturns.status, InventoryDocumentStatus.POSTED),
      ),
    )
    .groupBy(supplierReturns.inventoryReceiptItemId);

  return new Map(
    returnedLines.flatMap((returnedLine) =>
      returnedLine.inventoryReceiptItemId
        ? [[returnedLine.inventoryReceiptItemId, returnedLine.returned]]
        : [],
    ),
  );
}
