import { and, eq, sql } from 'drizzle-orm';

import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  supplierReturns,
} from '../../database/schemas/index.js';

/** SL đã trả NCC theo từng dòng của một phiếu nhập (khoá `inventory_receipt_items.id`), chỉ tính
 *  phiếu trả `POSTED` — dùng bởi
 *  `InventoryReceiptsService.postInventoryReceipt` để bù trừ trước khi ghi bút toán `RECEIPT`
 *  (`docs/CODEMAPS/inventory.md`). Lúc `post` phiếu nhập, mọi phiếu trả liên quan đã `POSTED`:
 *  phiếu nhập chỉ `post` được khi mọi IQC liên quan `COMPLETED`, và IQC chờ trả hàng chỉ
 *  `COMPLETED` sau khi phiếu trả `POSTED` (`completeIqcAfterSupplierReturn`). Plain function,
 *  không qua DI. */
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

  // Phiếu trả sinh từ IQC của phiếu nhập luôn mang dòng phiếu; `where` trên `inventoryReceiptId`
  // đã loại nhánh OS-IN.
  return new Map(
    returnedLines.flatMap((returnedLine) =>
      returnedLine.inventoryReceiptItemId
        ? [[returnedLine.inventoryReceiptItemId, returnedLine.returned]]
        : [],
    ),
  );
}
