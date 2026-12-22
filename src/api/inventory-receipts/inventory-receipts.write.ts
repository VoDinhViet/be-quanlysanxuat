import { and, eq, inArray, sql } from 'drizzle-orm';

import {
  qualityQuantitiesToLines,
  type QualityQuantities,
} from '../../common/utils/quality-quantities.js';
import { roundDecimal } from '../../common/utils/decimal.js';
import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import type { DbTransaction } from '../../database/database.type.js';
import { vnToday, vnZone } from '../../common/utils/time.js';
import {
  InventoryDocumentStatus,
  inventoryReceiptItems,
  inventoryReceipts,
  InventoryReceiptType,
  items,
  productionJobs,
  QualityInspectionOriginType,
  ReceiptStockKind,
  StockQualityStatus,
} from '../../database/schemas/index.js';
import { areReceiptIqcInspectionsCompleted } from '../iqc/iqc.query.js';
import { getReceiptShortageQtyByJobId } from '../ncrs/ncrs.query.js';

export async function generateReceiptCode(
  tx: DbTransaction,
  receiptDate: Date,
): Promise<string> {
  const year = vnZone(receiptDate).getFullYear();

  return generateDocumentCode(tx, DocumentType.INVENTORY_RECEIPT, year);
}

/** Phiếu nhập coi như đã `confirm`; `DRAFT` và `CANCELLED` không tính. */
export const CONFIRMED_RECEIPT_STATUSES = [
  InventoryDocumentStatus.PENDING_IQC,
  InventoryDocumentStatus.IQC_COMPLETED,
  InventoryDocumentStatus.PENDING_RECEIPT,
  InventoryDocumentStatus.POSTED,
];

/** SL các phiếu `PRODUCTION` đã `confirm` của Job, tách theo ngăn tồn của dòng. */
async function getProductionReceiptQuantitiesForJob(
  tx: DbTransaction,
  productionJobId: string,
): Promise<QualityQuantities> {
  const [received] = await tx
    .select({
      okQty:
        sql<number>`coalesce(sum(${inventoryReceiptItems.quantity}) filter (where ${inventoryReceiptItems.qualityStatus} = ${StockQualityStatus.OK}), 0)`.mapWith(
          Number,
        ),
      ngQty:
        sql<number>`coalesce(sum(${inventoryReceiptItems.quantity}) filter (where ${inventoryReceiptItems.qualityStatus} = ${StockQualityStatus.NG}), 0)`.mapWith(
          Number,
        ),
    })
    .from(inventoryReceiptItems)
    .innerJoin(
      inventoryReceipts,
      eq(inventoryReceipts.id, inventoryReceiptItems.receiptId),
    )
    .where(
      and(
        eq(inventoryReceipts.productionJobId, productionJobId),
        eq(inventoryReceipts.receiptType, InventoryReceiptType.PRODUCTION),
        inArray(inventoryReceipts.status, CONFIRMED_RECEIPT_STATUSES),
      ),
    );

  return received;
}

/** Tự sinh phiếu nhập kho TP thẳng ở `PENDING_RECEIPT` cho phần SL còn thiếu của Job: một dòng cho
 * ngăn OK và, nếu có hàng NG chấp nhận đặc biệt, một dòng cho ngăn NG.
 *
 * Rules:
 * - SL còn thiếu mỗi ngăn = mục tiêu (`targetQuantities`, mặc định `production_jobs.quantity` hàng
 *   OK) trừ SL phiếu `PRODUCTION` đã confirm và SL kho đếm thiếu (NCR `RECEIPT`) cùng ngăn, nên gọi
 *   lại nhiều lần không sinh trùng.
 * - Không qua `DRAFT` + `confirmInventoryReceipt`: OQC đã là gate chất lượng, `confirmedBy` gán luôn
 *   `userId` người confirm OQC.
 * - Plain function nhận `tx` vì `OqcModule`/`IqcModule` không import `InventoryReceiptsModule`.
 *
 * See `docs/CODEMAPS/inventory.md`. */
export async function createProductionReceiptForJob(
  tx: DbTransaction,
  productionJobId: string,
  userId: string,
  targetQuantities?: QualityQuantities,
): Promise<void> {
  const [job] = await tx
    .select({
      itemId: productionJobs.itemId,
      quantity: productionJobs.quantity,
      productionOrderId: productionJobs.productionOrderId,
      unitId: items.unitId,
    })
    .from(productionJobs)
    .innerJoin(items, eq(items.id, productionJobs.itemId))
    .where(eq(productionJobs.id, productionJobId));

  if (!job) {
    return;
  }

  const [received, shortage] = await Promise.all([
    getProductionReceiptQuantitiesForJob(tx, productionJobId),
    getReceiptShortageQtyByJobId(tx, productionJobId),
  ]);
  const target = targetQuantities ?? {
    okQty: job.quantity,
    ngQty: 0,
  };
  // Làm tròn theo scale của cột SL để tổng cộng dồn không sinh phiếu 0.000000001.
  const receiptLines = qualityQuantitiesToLines({
    okQty: roundDecimal(target.okQty - received.okQty - shortage.okQty),
    ngQty: roundDecimal(target.ngQty - received.ngQty - shortage.ngQty),
  });
  if (!receiptLines.length) {
    return;
  }

  const receiptDate = vnToday();
  const code = await generateReceiptCode(tx, receiptDate);
  const confirmedAt = new Date();

  const [inventoryReceipt] = await tx
    .insert(inventoryReceipts)
    .values({
      code,
      receiptType: InventoryReceiptType.PRODUCTION,
      stockKind: ReceiptStockKind.FINISHED_GOODS,
      receiptDate,
      productionJobId,
      productionOrderId: job.productionOrderId,
      status: InventoryDocumentStatus.PENDING_RECEIPT,
      createdBy: userId,
      confirmedBy: userId,
      confirmedAt,
    })
    .returning({ id: inventoryReceipts.id });

  await tx.insert(inventoryReceiptItems).values(
    receiptLines.map((line) => ({
      ...line,
      receiptId: inventoryReceipt.id,
      itemId: job.itemId,
      unitId: job.unitId,
    })),
  );
}

/** Đưa phiếu `PENDING_IQC`/`IQC_COMPLETED` về đúng trạng thái theo IQC hiện có; bỏ qua khi IQC vừa
 *  ghi không neo vào phiếu nhập. Gọi trong tx của mọi điểm ghi IQC; plain function, không qua DI
 *  (cùng lý do `createProductionReceiptForJob`). Chiều `IQC_COMPLETED -> PENDING_IQC` là chủ đích:
 *  IQC đã `COMPLETED` vẫn `confirm` lại được. */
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

  // Khoá phiếu TRƯỚC khi đọc IQC: hai lần confirm song song trên cùng phiếu phải nối đuôi nhau, nếu
  // không mỗi bên chỉ thấy IQC của mình đã `COMPLETED` và phiếu kẹt ở `PENDING_IQC`.
  const [inventoryReceipt] = await tx
    .select({ status: inventoryReceipts.status })
    .from(inventoryReceipts)
    .where(eq(inventoryReceipts.id, inspection.originId))
    .for('update');

  if (
    !inventoryReceipt ||
    (inventoryReceipt.status !== InventoryDocumentStatus.PENDING_IQC &&
      inventoryReceipt.status !== InventoryDocumentStatus.IQC_COMPLETED)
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
