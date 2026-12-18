import { and, count, eq, isNull, ne, sql } from 'drizzle-orm';

import { groupBy } from '../../common/utils/array.js';
import { roundDecimal } from '../../common/utils/decimal.js';
import { plannedSupplyQuantity } from '../../common/utils/supply-quantity.js';
import { vnToday } from '../../common/utils/time.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  items,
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
  units,
  UnitType,
} from '../../database/schemas/index.js';

/**
 * Đếm công đoạn chưa có `completedDate` của Job: node FG (`isFinalAssembly`) hoặc mọi node còn lại.
 * Công đoạn đóng tay đã có `completedDate` nên không bị đếm.
 */
export async function countPendingOperations(
  executor: Database | DbTransaction,
  productionJobId: string,
  isFinalAssembly: boolean,
): Promise<number> {
  const [{ total }] = await executor
    .select({ total: count() })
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
        isFinalAssembly
          ? eq(productionJobBomItems.itemType, ProductionJobBomItemType.FG)
          : ne(productionJobBomItems.itemType, ProductionJobBomItemType.FG),
        isNull(productionJobOperations.completedDate),
      ),
    );

  return total;
}

/**
 * Đẩy Job `IN_PROGRESS → WAITING_QC` khi không còn công đoạn nào của node FG dở. Dùng chung cho
 * `ProductionExecutionService.createJobOperationReport` và `recomputeOutsourcedOperationProgress`
 * (công đoạn FG gia công ngoài hoàn tất qua OS-IN).
 */
export async function closeJobIfFinalAssemblyDone(
  tx: DbTransaction,
  productionJobId: string,
): Promise<void> {
  const pendingFinalAssemblyCount = await countPendingOperations(
    tx,
    productionJobId,
    true,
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
        content:
          'Hoàn thành toàn bộ công đoạn thành phẩm — chuyển sang Yêu cầu QC',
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
      manualClosedAt: productionJobOperations.manualClosedAt,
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
      // Công đoạn đóng tay giữ nguyên ngày hoàn thành dù SL nhận về chưa đủ kế hoạch.
      completedDate: operation.manualClosedAt
        ? undefined
        : isCompleted
          ? vnToday()
          : null,
      lastReportedAt: new Date(),
    })
    .where(eq(productionJobOperations.id, productionJobOperationId));

  if (isCompleted && operation.itemType === ProductionJobBomItemType.FG) {
    await closeJobIfFinalAssemblyDone(tx, operation.productionJobId);
  }
}

/** Mức NG cho phép đặt ở LSX: tối đa một trong hai có giá trị. */
export interface NgAllowance {
  allowedNgPercent: number | null;
  allowedNgQuantity: number | null;
}

/**
 * SL NG tối đa cho phép của một công đoạn: `%` tính trên SL kế hoạch của công đoạn đó, `SL` là số
 * cố định cho mỗi công đoạn. `null` khi LSX chưa đặt mức nào.
 */
export function getAllowedRejectedQuantity(
  allowance: NgAllowance | undefined,
  plannedQuantity: number,
): number | null {
  if (allowance?.allowedNgPercent != null) {
    return roundDecimal((plannedQuantity * allowance.allowedNgPercent) / 100);
  }

  return allowance?.allowedNgQuantity ?? null;
}

/**
 * Mức đầu vào của từng công đoạn trong Job theo luật ngưỡng NG: số tối đa công đoạn nhận được
 * (SL đạt + NG). Không lưu, tính lại từ tiến độ các bước đứng trước mỗi lần đọc.
 *
 * Rules:
 * - Công đoạn không có bước đứng trước nhận SL kế hoạch của node cộng NG% của Job, làm tròn xuống
 *   theo ĐVT (`plannedSupplyQuantity`), cùng số vật tư đã cộng NG.
 * - Bước đứng trước là công đoạn có `successorId` trỏ tới nó, gồm bước cuối của node con. Công
 *   đoạn nhận SL đạt ít nhất trong các bước đó, không vượt mức trên.
 * - SL đạt của node con chia cho `quantity` (số con trên một cụm cha) rồi làm tròn xuống.
 */
export async function getOperationInputQuantities(
  executor: Database | DbTransaction,
  job: { id: string; ngPercent: number },
): Promise<Map<string, number>> {
  const [nodes, operations] = await Promise.all([
    executor
      .select({
        id: productionJobBomItems.id,
        quantity: productionJobBomItems.quantity,
        plannedQuantity: productionJobBomItems.plannedQuantity,
        unitType: units.type,
      })
      .from(productionJobBomItems)
      .leftJoin(items, eq(items.id, productionJobBomItems.itemId))
      .leftJoin(units, eq(units.id, items.unitId))
      .where(eq(productionJobBomItems.productionJobId, job.id)),
    executor
      .select({
        id: productionJobOperations.id,
        productionJobBomItemId: productionJobOperations.productionJobBomItemId,
        successorId: productionJobOperations.successorId,
        completedQuantity: productionJobOperations.completedQuantity,
      })
      .from(productionJobOperations)
      .where(eq(productionJobOperations.productionJobId, job.id)),
  ]);

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const predecessorsBySuccessorId = groupBy(
    operations.filter((operation) => operation.successorId),
    (operation) => operation.successorId,
  );

  return new Map(
    operations.map((operation) => {
      const node = nodeById.get(operation.productionJobBomItemId)!;
      const startQuantity = plannedSupplyQuantity(
        node.plannedQuantity,
        job.ngPercent,
        null,
        node.unitType ?? UnitType.QUANTITY,
      );
      const predecessorQuantities = (
        predecessorsBySuccessorId.get(operation.id) ?? []
      ).map((predecessor) => {
        const predecessorNode = nodeById.get(
          predecessor.productionJobBomItemId,
        )!;

        // Cùng node: SL đạt chuyển nguyên sang bước sau (kể cả số lẻ). Node con: chia theo số cụm con
        // trên một cụm cha, làm tròn xuống vì không lắp được nửa cụm.
        if (predecessorNode.id === node.id) {
          return predecessor.completedQuantity;
        }

        return Math.floor(
          roundDecimal(
            predecessor.completedQuantity / predecessorNode.quantity,
            6,
          ),
        );
      });

      return [operation.id, Math.min(startQuantity, ...predecessorQuantities)];
    }),
  );
}
