import { and, count, eq, isNull, sql } from 'drizzle-orm';

import { vnToday } from '../../common/utils/time.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  OperationType,
  OutsourcingReceiptStatus,
  outsourcingOrderItems,
  outsourcingReceiptItems,
  outsourcingReceipts,
  productionJobBomItems,
  ProductionJobBomItemType,
  ProductionJobLogAction,
  productionJobLogs,
  productionJobOperations,
  productionJobs,
  ProductionJobStatus,
  supplierReturns,
} from '../../database/schemas/index.js';

/**
 * Đẩy Job `IN_PROGRESS → WAITING_QC` khi không còn công đoạn nào của node FG dở. Dùng chung cho
 * `ProductionExecutionService.createJobOperationReport` và `recomputeOutsourcedOperationProgress`
 * (công đoạn FG gia công ngoài hoàn tất qua OS-IN).
 */
export async function closeJobIfFinalAssemblyDone(
  tx: DbTransaction,
  productionJobId: string,
): Promise<void> {
  const [{ pendingFinalAssemblyCount }] = await tx
    .select({ pendingFinalAssemblyCount: count() })
    .from(productionJobOperations)
    .innerJoin(
      productionJobBomItems,
      eq(
        productionJobBomItems.id,
        productionJobOperations.productionJobBomItemId,
      ),
    )
    .where(
      and(
        eq(productionJobOperations.productionJobId, productionJobId),
        eq(productionJobBomItems.itemType, ProductionJobBomItemType.FG),
        isNull(productionJobOperations.completedDate),
      ),
    );

  if (pendingFinalAssemblyCount === 0) {
    const [closedJob] = await tx
      .update(productionJobs)
      .set({ status: ProductionJobStatus.WAITING_QC })
      .where(
        and(
          eq(productionJobs.id, productionJobId),
          eq(productionJobs.status, ProductionJobStatus.IN_PROGRESS),
        ),
      )
      .returning({ id: productionJobs.id });

    // `performedBy` NULL: mốc này có 3 đường trigger, một trong đó (post OS-IN) không có actor
    // người thật — lý lẽ đầy đủ ở doc bảng `production_job_logs`.
    if (closedJob) {
      await tx.insert(productionJobLogs).values({
        productionJobId,
        action: ProductionJobLogAction.WAITING_QC,
        content: 'Hoàn thành toàn bộ công đoạn Cấp 0 — chuyển sang Yêu cầu QC',
        performedBy: null,
      });
    }
  }
}

/**
 * Đếm công đoạn (mọi loại, không lọc node FG) của Job chưa `completedDate` — gate của
 * `closeJobIfQcCovered` (`oqc.query.ts`). Chỉ đếm `quality_inspections` đã đóng thì một công đoạn
 * `OUTSOURCE` có IQC `COMPLETED` sẽ đẩy nhầm cả Job sang `WAITING_DELIVERY` dù công đoạn khác
 * còn dở.
 */
export async function countPendingJobOperations(
  db: Database | DbTransaction,
  productionJobId: string,
): Promise<number> {
  const [{ total }] = await db
    .select({ total: count() })
    .from(productionJobOperations)
    .where(
      and(
        eq(productionJobOperations.productionJobId, productionJobId),
        isNull(productionJobOperations.completedDate),
      ),
    );

  return total;
}

/**
 * Tính lại `completedQuantity`/`completedDate` của một công đoạn `OUTSOURCE` từ Σ SL đã nhận về
 * (OS-IN `POSTED` trỏ đúng công đoạn), trừ SL đã trả NCC (`supplier_returns` `POSTED`, cùng lý do
 * `receivedQuantityByOrderIdSubquery` ở `outsourcing-orders.query.ts`) — nguồn ghi duy nhất cho 2
 * cột này ở nhánh gia công ngoài, đối xứng `ProductionExecutionService.createJobOperationReport` ở
 * nhánh trong nhà. Gọi trong CÙNG `tx` với `create`/`cancel` OS-IN (`OutsourcingReceiptsService`)
 * và `post` phiếu trả sinh từ OS-IN (`SupplierReturnsService.postSupplierReturn`).
 * Không suy `rejectedQuantity` từ IQC, giữ nguyên 0.
 */
export async function recomputeOutsourcedOperationProgress(
  tx: DbTransaction,
  productionJobOperationId: string,
): Promise<void> {
  const [operation] = await tx
    .select({
      type: productionJobOperations.type,
      productionJobId: productionJobOperations.productionJobId,
      itemType: productionJobBomItems.itemType,
      plannedQuantity: productionJobBomItems.plannedQuantity,
    })
    .from(productionJobOperations)
    .innerJoin(
      productionJobBomItems,
      eq(
        productionJobBomItems.id,
        productionJobOperations.productionJobBomItemId,
      ),
    )
    .where(eq(productionJobOperations.id, productionJobOperationId))
    .for('update');

  // Công đoạn có thể đã bị hard-delete (FK `outsourcing_order_items.production_job_operation_id`
  // về NULL) hoặc lỡ trỏ nhầm công đoạn INHOUSE — bỏ qua, không đè số do report tay cộng dồn.
  if (!operation || operation.type !== OperationType.OUTSOURCE) {
    return;
  }

  const [[{ receivedQuantity: rawReceivedQuantity }], [{ returnedQuantity }]] =
    await Promise.all([
      tx
        .select({
          receivedQuantity:
            sql<number>`coalesce(sum(${outsourcingReceiptItems.quantity}), 0)`.mapWith(
              Number,
            ),
        })
        .from(outsourcingOrderItems)
        .innerJoin(
          outsourcingReceiptItems,
          eq(
            outsourcingReceiptItems.outsourcingOrderItemId,
            outsourcingOrderItems.id,
          ),
        )
        .innerJoin(
          outsourcingReceipts,
          and(
            eq(
              outsourcingReceipts.id,
              outsourcingReceiptItems.outsourcingReceiptId,
            ),
            eq(outsourcingReceipts.status, OutsourcingReceiptStatus.POSTED),
          ),
        )
        .where(
          eq(
            outsourcingOrderItems.productionJobOperationId,
            productionJobOperationId,
          ),
        ),
      tx
        .select({
          returnedQuantity:
            sql<number>`coalesce(sum(${supplierReturns.quantity}), 0)`.mapWith(
              Number,
            ),
        })
        .from(outsourcingOrderItems)
        .innerJoin(
          outsourcingReceiptItems,
          eq(
            outsourcingReceiptItems.outsourcingOrderItemId,
            outsourcingOrderItems.id,
          ),
        )
        .innerJoin(
          supplierReturns,
          eq(
            supplierReturns.outsourcingReceiptItemId,
            outsourcingReceiptItems.id,
          ),
        )
        .where(
          and(
            eq(
              outsourcingOrderItems.productionJobOperationId,
              productionJobOperationId,
            ),
            eq(supplierReturns.status, InventoryDocumentStatus.POSTED),
          ),
        ),
    ]);

  const receivedQuantity = Math.max(rawReceivedQuantity - returnedQuantity, 0);

  const isCompleted = receivedQuantity >= operation.plannedQuantity;

  await tx
    .update(productionJobOperations)
    .set({
      completedQuantity: receivedQuantity,
      completedDate: isCompleted ? vnToday() : null,
      lastReportedAt: new Date(),
    })
    .where(eq(productionJobOperations.id, productionJobOperationId));

  if (isCompleted && operation.itemType === ProductionJobBomItemType.FG) {
    await closeJobIfFinalAssemblyDone(tx, operation.productionJobId);
  }
}
