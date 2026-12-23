import { asc, eq, inArray, sql, type SQL } from 'drizzle-orm';

import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  inventoryBalances,
  productionJobIssues,
  productionJobs,
  StockQualityStatus,
} from '../../database/schemas/index.js';

export async function getInventoryBalancesForUpdate(
  tx: DbTransaction,
  itemIds: string[],
): Promise<
  { itemId: string; qualityStatus: StockQualityStatus; quantity: number }[]
> {
  if (!itemIds.length) {
    return [];
  }

  return tx
    .select({
      itemId: inventoryBalances.itemId,
      qualityStatus: inventoryBalances.qualityStatus,
      quantity: inventoryBalances.quantity,
    })
    .from(inventoryBalances)
    .where(inArray(inventoryBalances.itemId, itemIds))
    .orderBy(
      asc(inventoryBalances.itemId),
      asc(inventoryBalances.qualityStatus),
    )
    .for('update');
}

export function onHandQuantityByItemSubquery(db: Database) {
  return db
    .select({
      itemId: inventoryBalances.itemId,
      onHand: sql<number>`sum(${inventoryBalances.quantity})`
        .mapWith(Number)
        .as('on_hand'),
    })
    .from(inventoryBalances)
    .groupBy(inventoryBalances.itemId)
    .as('item_on_hand');
}

export async function getOnHandQuantityByItemId(
  db: Database | DbTransaction,
  itemIds: string[],
): Promise<Map<string, number>> {
  if (!itemIds.length) {
    return new Map();
  }

  const balances = await db
    .select({
      itemId: inventoryBalances.itemId,
      onHand: sql<number>`sum(${inventoryBalances.quantity})`.mapWith(Number),
    })
    .from(inventoryBalances)
    .where(inArray(inventoryBalances.itemId, itemIds))
    .groupBy(inventoryBalances.itemId);

  return new Map(balances.map((balance) => [balance.itemId, balance.onHand]));
}

export function jobIssueDemandSubquery(
  db: Database,
  scope: {
    productionJobId?: string | null;
    productionOrderId?: string | null;
  },
) {
  let where: SQL = sql`false`;
  if (scope.productionJobId) {
    where = eq(productionJobs.id, scope.productionJobId);
  } else if (scope.productionOrderId) {
    where = eq(productionJobs.productionOrderId, scope.productionOrderId);
  }

  return db
    .select({
      itemId: productionJobIssues.itemId,
      bomDemand: sql<number>`sum(${productionJobIssues.requiredQty})`
        .mapWith(Number)
        .as('bom_demand'),
    })
    .from(productionJobIssues)
    .innerJoin(
      productionJobs,
      eq(productionJobs.id, productionJobIssues.productionJobId),
    )
    .where(where)
    .groupBy(productionJobIssues.itemId)
    .as('job_issue_demand');
}

export function itemStockColumns(
  balance: ReturnType<typeof onHandQuantityByItemSubquery>,
  demand: ReturnType<typeof jobIssueDemandSubquery>,
) {
  const onHandSql = sql<number>`coalesce(${balance.onHand}, 0)`;
  const bomDemandSql = sql<number>`coalesce(${demand.bomDemand}, 0)`;

  return {
    onHand: onHandSql.mapWith(Number),
    bomDemand: bomDemandSql.mapWith(Number),
    fromStock: sql<number>`least(${onHandSql}, ${bomDemandSql})`.mapWith(
      Number,
    ),
  };
}
