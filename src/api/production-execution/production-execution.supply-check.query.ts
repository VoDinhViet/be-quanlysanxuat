import { HttpStatus } from '@nestjs/common';
import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';

import { roundDecimal } from '../../common/utils/decimal.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  items,
  outsourcingOrderItems,
  outsourcingOrders,
  ProductionJobBomItemType,
  productionJobBomItems,
  productionJobIssues,
  productionJobOperations,
  productionJobs,
  units,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { getIssuedQuantities } from '../inventory-requisitions/inventory-requisitions.query.js';
import { RECEIVING_STATUSES } from '../outsourcing-orders/outsourcing-orders.query.js';

export type SupplyShortage = {
  itemId: string;
  code: string;
  name: string;
  unitName: string;
  requiredQuantity: number;
  issuedQuantity: number;
  missingQuantity: number;
};

/** Khoá theo JOB trong transaction: hai công đoạn chung vật tư không cùng đọc một số "đã lãnh" rồi
 * cùng lọt. Advisory lock để không đụng thứ tự khoá dòng công đoạn → JOB của các lệnh khác. */
export async function lockJobSupplyCheck(
  tx: DbTransaction,
  productionJobId: string,
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${productionJobId}, 0))`,
  );
}

/**
 * Vật tư còn thiếu khi các công đoạn trong `addedByOperationId` làm thêm số tương ứng (đạt + NG).
 *
 * Rules:
 * - Cần = Σ định mức × SL đã làm của mọi công đoạn trong JOB dùng vật tư, không quá `requiredQty`
 *   của JOB (mức tối đa phiếu lãnh cho phép).
 * - SL đã làm = lớn hơn giữa đạt + NG và SL đã gửi gia công, phần làm thêm cộng vào đạt + NG.
 * - Chỉ xét vật tư mà công đoạn trong `addedByOperationId` dùng và còn trong danh sách vật tư JOB.
 * - JOB không bật `requiresSupplyIssue` thì không thiếu gì.
 */
export async function getSupplyShortages(
  db: Database | DbTransaction,
  productionJobId: string,
  addedByOperationId: Map<string, number>,
): Promise<SupplyShortage[]> {
  if (!addedByOperationId.size) {
    return [];
  }

  const [job] = await db
    .select({ requiresSupplyIssue: productionJobs.requiresSupplyIssue })
    .from(productionJobs)
    .where(eq(productionJobs.id, productionJobId));
  if (!job?.requiresSupplyIssue) {
    return [];
  }

  const jobOperations = await db
    .select({
      id: productionJobOperations.id,
      completedQuantity: productionJobOperations.completedQuantity,
      rejectedQuantity: productionJobOperations.rejectedQuantity,
    })
    .from(productionJobOperations)
    .where(eq(productionJobOperations.productionJobId, productionJobId));
  const supplies = await db
    .select({
      operationId: productionJobBomItems.productionJobOperationId,
      itemId: productionJobBomItems.itemId,
      quantityPerUnit: productionJobBomItems.quantity,
      code: items.code,
      name: items.name,
      unitName: units.name,
      maxQuantity: productionJobIssues.requiredQty,
    })
    .from(productionJobBomItems)
    // Vật tư đã bị xoá khỏi danh sách của JOB thì phiếu lãnh cũng không lãnh được (`E230`).
    .innerJoin(
      productionJobIssues,
      and(
        eq(
          productionJobIssues.productionJobId,
          productionJobBomItems.productionJobId,
        ),
        eq(productionJobIssues.itemId, productionJobBomItems.itemId),
      ),
    )
    .innerJoin(items, eq(items.id, productionJobBomItems.itemId))
    .innerJoin(units, eq(units.id, items.unitId))
    .where(
      and(
        eq(productionJobBomItems.productionJobId, productionJobId),
        eq(productionJobBomItems.itemType, ProductionJobBomItemType.SUPPLY),
        isNotNull(productionJobBomItems.productionJobOperationId),
      ),
    );
  const checkedItemIds = new Set(
    supplies
      .filter((supply) => addedByOperationId.has(supply.operationId!))
      .map((supply) => supply.itemId!),
  );
  if (!checkedItemIds.size) {
    return [];
  }

  const sentLines = await db
    .select({
      operationId: outsourcingOrderItems.productionJobOperationId,
      quantity: sql<number>`sum(${outsourcingOrderItems.quantity})`.mapWith(
        Number,
      ),
    })
    .from(outsourcingOrderItems)
    .innerJoin(
      outsourcingOrders,
      eq(outsourcingOrders.id, outsourcingOrderItems.outsourcingOrderId),
    )
    .where(
      and(
        inArray(
          outsourcingOrderItems.productionJobOperationId,
          jobOperations.map((operation) => operation.id),
        ),
        inArray(outsourcingOrders.status, [...RECEIVING_STATUSES]),
      ),
    )
    .groupBy(outsourcingOrderItems.productionJobOperationId);
  const sentByOperationId = new Map(
    sentLines.map((line) => [line.operationId, line.quantity]),
  );
  const workedByOperationId = new Map(
    jobOperations.map((operation) => {
      const reported =
        operation.completedQuantity +
        operation.rejectedQuantity +
        (addedByOperationId.get(operation.id) ?? 0);
      const sent = sentByOperationId.get(operation.id) ?? 0;
      return [operation.id, Math.max(reported, sent)];
    }),
  );

  const issuedByItemId = await getIssuedQuantities(db, {
    productionJobId,
    itemIds: [...checkedItemIds],
  });

  return [...checkedItemIds].flatMap((itemId) => {
    const itemSupplies = supplies.filter((supply) => supply.itemId === itemId);
    const consumed = itemSupplies.reduce(
      (total, supply) =>
        total +
        supply.quantityPerUnit *
          (workedByOperationId.get(supply.operationId!) ?? 0),
      0,
    );
    const { code, name, unitName, maxQuantity } = itemSupplies[0];
    const requiredQuantity = roundDecimal(Math.min(consumed, maxQuantity));
    const issuedQuantity = roundDecimal(issuedByItemId.get(itemId) ?? 0);
    const missingQuantity = roundDecimal(requiredQuantity - issuedQuantity);
    if (missingQuantity <= 0) return [];

    return [
      {
        itemId,
        code,
        name,
        unitName,
        requiredQuantity,
        issuedQuantity,
        missingQuantity,
      },
    ];
  });
}

/** Khoá JOB rồi chặn (`E392`) nếu làm thêm số này mà chưa lãnh đủ vật tư. */
export async function assertSupplyIssued(
  tx: DbTransaction,
  productionJobId: string,
  addedByOperationId: Map<string, number>,
): Promise<void> {
  await lockJobSupplyCheck(tx, productionJobId);
  const shortages = await getSupplyShortages(
    tx,
    productionJobId,
    addedByOperationId,
  );
  if (!shortages.length) return;

  const details = shortages.map((shortage) => ({
    property: shortage.code,
    code: ErrorCode.E392,
    message: `${shortage.name} thiếu ${shortage.missingQuantity} ${shortage.unitName}`,
  }));
  throw new AppException(
    ErrorCode.E392,
    HttpStatus.UNPROCESSABLE_ENTITY,
    `Chưa lãnh đủ vật tư: ${details.map((detail) => detail.message).join('; ')}.`,
    details,
  );
}

/** `assertSupplyIssued` cho mọi công đoạn trong phiếu gia công, gọi sau khi phiếu đã `SENT`. */
export async function assertSupplyIssuedForOrder(
  tx: DbTransaction,
  outsourcingOrderId: string,
): Promise<void> {
  const lines = await tx
    .select({
      productionJobId: productionJobOperations.productionJobId,
      operationId: productionJobOperations.id,
    })
    .from(outsourcingOrderItems)
    .innerJoin(
      productionJobOperations,
      eq(
        productionJobOperations.id,
        outsourcingOrderItems.productionJobOperationId,
      ),
    )
    .where(eq(outsourcingOrderItems.outsourcingOrderId, outsourcingOrderId))
    // Thứ tự cố định để hai phiếu chung JOB không khoá chéo nhau.
    .orderBy(asc(productionJobOperations.productionJobId));

  // SL của phiếu đã nằm trong "SL đã gửi" nên không cộng thêm gì.
  const addedByJobId = new Map<string, Map<string, number>>();
  for (const { productionJobId, operationId } of lines) {
    const addedByOperationId =
      addedByJobId.get(productionJobId) ?? new Map<string, number>();
    addedByJobId.set(productionJobId, addedByOperationId.set(operationId, 0));
  }

  for (const [productionJobId, addedByOperationId] of addedByJobId) {
    await assertSupplyIssued(tx, productionJobId, addedByOperationId);
  }
}
