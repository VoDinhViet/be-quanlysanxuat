import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  notInArray,
} from 'drizzle-orm';

import { roundDecimal } from '../../common/utils/decimal.js';
import type { DbTransaction } from '../../database/database.type.js';
import {
  NcrStatus,
  ncrs,
  OperationQuantitySource,
  outsourcingOrderItems,
  outsourcingOrders,
  OutsourcingOrderStatus,
  ProductionJobLogAction,
  productionJobLogs,
  productionJobOperationQuantityLogs,
  productionJobOperations,
} from '../../database/schemas/index.js';
import { getReceivedQuantityByOrderItemIds } from '../outsourcing-receipts/outsourcing-received-quantity.query.js';
import { getOperationInputQuantities } from './production-jobs.query.js';

export async function hasPendingGoods(
  tx: DbTransaction,
  productionJobId: string,
): Promise<boolean> {
  return (
    (await hasUnfinishedOperationNcr(tx, productionJobId)) ||
    (await hasGoodsAtSupplier(tx, productionJobId)) ||
    (await hasUnprocessedLateGoods(tx, productionJobId))
  );
}

async function hasUnfinishedOperationNcr(
  tx: DbTransaction,
  productionJobId: string,
): Promise<boolean> {
  const [unfinishedNcr] = await tx
    .select({ id: ncrs.id })
    .from(ncrs)
    .where(
      and(
        eq(ncrs.productionJobId, productionJobId),
        isNotNull(ncrs.productionJobOperationId),
        notInArray(ncrs.status, [NcrStatus.CLOSED, NcrStatus.PENDING_QC]),
      ),
    )
    .limit(1);

  return Boolean(unfinishedNcr);
}

async function hasGoodsAtSupplier(
  tx: DbTransaction,
  productionJobId: string,
): Promise<boolean> {
  const sentItems = await tx
    .select({
      id: outsourcingOrderItems.id,
      quantity: outsourcingOrderItems.quantity,
    })
    .from(outsourcingOrderItems)
    .innerJoin(
      outsourcingOrders,
      eq(outsourcingOrders.id, outsourcingOrderItems.outsourcingOrderId),
    )
    .innerJoin(
      productionJobOperations,
      eq(
        productionJobOperations.id,
        outsourcingOrderItems.productionJobOperationId,
      ),
    )
    .where(
      and(
        eq(productionJobOperations.productionJobId, productionJobId),
        isNull(productionJobOperations.manualClosedAt),
        inArray(outsourcingOrders.status, [
          OutsourcingOrderStatus.SENT,
          OutsourcingOrderStatus.PARTIAL,
        ]),
      ),
    );
  const receivedQuantityByItemId = await getReceivedQuantityByOrderItemIds(
    tx,
    sentItems.map((item) => item.id),
  );

  return sentItems.some(
    (item) =>
      roundDecimal(receivedQuantityByItemId.get(item.id) ?? 0) <
      roundDecimal(item.quantity),
  );
}

async function hasUnprocessedLateGoods(
  tx: DbTransaction,
  productionJobId: string,
): Promise<boolean> {
  const [waitingQcLog] = await tx
    .select({ createdAt: productionJobLogs.createdAt })
    .from(productionJobLogs)
    .where(
      and(
        eq(productionJobLogs.productionJobId, productionJobId),
        eq(productionJobLogs.action, ProductionJobLogAction.WAITING_QC),
      ),
    )
    .orderBy(desc(productionJobLogs.createdAt))
    .limit(1);
  if (!waitingQcLog) {
    return false;
  }

  const lateReturns = await tx
    .selectDistinct({
      operationId: productionJobOperationQuantityLogs.productionJobOperationId,
    })
    .from(productionJobOperationQuantityLogs)
    .innerJoin(
      productionJobOperations,
      eq(
        productionJobOperations.id,
        productionJobOperationQuantityLogs.productionJobOperationId,
      ),
    )
    .where(
      and(
        eq(productionJobOperations.productionJobId, productionJobId),
        inArray(productionJobOperationQuantityLogs.source, [
          OperationQuantitySource.OUTSOURCING_RECEIPT,
          OperationQuantitySource.SPECIAL_ACCEPTANCE,
          OperationQuantitySource.REMAKE_RETURN,
        ]),
        gt(productionJobOperationQuantityLogs.completedQuantityDelta, 0),
        gt(
          productionJobOperationQuantityLogs.createdAt,
          waitingQcLog.createdAt,
        ),
      ),
    );
  if (lateReturns.length === 0) {
    return false;
  }

  const operations = await tx
    .select({
      id: productionJobOperations.id,
      successorId: productionJobOperations.successorId,
      completedQuantity: productionJobOperations.completedQuantity,
      rejectedQuantity: productionJobOperations.rejectedQuantity,
      manualClosedAt: productionJobOperations.manualClosedAt,
    })
    .from(productionJobOperations)
    .where(eq(productionJobOperations.productionJobId, productionJobId));
  const operationById = new Map(
    operations.map((operation) => [operation.id, operation]),
  );
  const inputQuantities = await getOperationInputQuantities(
    tx,
    productionJobId,
  );

  for (const { operationId } of lateReturns) {
    let successorId = operationById.get(operationId)?.successorId;

    while (successorId) {
      const successor = operationById.get(successorId);
      if (!successor || successor.manualClosedAt) {
        break;
      }

      const processedQuantity = roundDecimal(
        successor.completedQuantity + successor.rejectedQuantity,
      );
      if (
        processedQuantity < roundDecimal(inputQuantities.get(successorId) ?? 0)
      ) {
        return true;
      }

      successorId = successor.successorId;
    }
  }

  return false;
}
