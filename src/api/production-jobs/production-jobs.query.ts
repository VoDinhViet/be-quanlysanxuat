import { HttpStatus } from '@nestjs/common';
import { and, count, eq, isNull, ne, sql } from 'drizzle-orm';

import { groupBy } from '../../common/utils/array.js';
import { roundDecimal } from '../../common/utils/decimal.js';
import { plannedSupplyQuantity } from '../../common/utils/supply-quantity.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  items,
  ncrs,
  productionJobBomItems,
  ProductionJobBomItemType,
  productionJobOperations,
  ProductionJobStatus,
  units,
  UnitType,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';

export async function countOpenOperations(
  executor: Database | DbTransaction,
  productionJobId: string,
  isFinishedGoodStep: boolean,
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
        isFinishedGoodStep
          ? eq(productionJobBomItems.itemType, ProductionJobBomItemType.FG)
          : ne(productionJobBomItems.itemType, ProductionJobBomItemType.FG),
        isNull(productionJobOperations.completedDate),
      ),
    );

  return total;
}

export async function countOpenJobOperations(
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

export interface NgAllowance {
  allowedNgPercent: number | null;
  allowedNgQuantity: number | null;
}

export function getAllowedNgQuantity(
  allowance: NgAllowance | undefined,
  plannedQuantity: number,
): number | null {
  if (allowance?.allowedNgPercent != null) {
    return roundDecimal((plannedQuantity * allowance.allowedNgPercent) / 100);
  }

  return allowance?.allowedNgQuantity ?? null;
}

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

export const ncrCoveredNgQuantity =
  sql<number>`${ncrs.ngQty} - CASE WHEN ${ncrs.approvedAt} IS NOT NULL THEN ${ncrs.specialAcceptQty} ELSE 0 END - ${ncrs.returnedQty}`.mapWith(
    Number,
  );

export function assertJobInProgress(status: ProductionJobStatus): void {
  if (status === ProductionJobStatus.SUSPENDED) {
    throw new AppException(ErrorCode.E378, HttpStatus.CONFLICT);
  }

  if (status !== ProductionJobStatus.IN_PROGRESS) {
    throw new AppException(ErrorCode.E087, HttpStatus.CONFLICT);
  }
}
