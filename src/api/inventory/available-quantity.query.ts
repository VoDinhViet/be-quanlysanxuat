import { eq, inArray, sql } from 'drizzle-orm';

import type { Database, DbTransaction } from '../../database/database.type.js';
import { items } from '../../database/schemas/index.js';
import {
  remainingBomDemandByItemSubquery,
  requisitionHeldQuantityByItemSubquery,
} from '../inventory-requisitions/inventory-requisitions.query.js';
import { balanceByItemSubquery } from './inventory.query.js';

export function stockSqlFragments(
  onHandByItem: ReturnType<typeof balanceByItemSubquery>,
  heldByItem: ReturnType<typeof requisitionHeldQuantityByItemSubquery>,
  remainingDemandByItem: ReturnType<typeof remainingBomDemandByItemSubquery>,
) {
  const onHandSql = () => sql<number>`coalesce(${onHandByItem.onHand}, 0)`;
  const reservedSql = () =>
    sql<number>`coalesce(${heldByItem.heldQuantity}, 0)`;
  const heldForJobsSql = () =>
    sql<number>`coalesce(${heldByItem.heldForJobsQuantity}, 0)`;
  const bomDemandSql = () =>
    sql<number>`greatest(coalesce(${remainingDemandByItem.remainingDemand}, 0) - (${heldForJobsSql()}), 0)`;
  const availableSql = () =>
    sql<number>`(${onHandSql()}) - (${reservedSql()}) - (${bomDemandSql()})`;

  return { onHandSql, reservedSql, bomDemandSql, availableSql };
}

export function availableQuantityByItemSubquery(
  db: Database | DbTransaction,
  excludeJobId?: string,
) {
  const onHandByItem = balanceByItemSubquery(db);
  const heldByItem = requisitionHeldQuantityByItemSubquery(db);
  const remainingDemandByItem = remainingBomDemandByItemSubquery(
    db,
    excludeJobId,
  );
  const { availableSql } = stockSqlFragments(
    onHandByItem,
    heldByItem,
    remainingDemandByItem,
  );

  return db
    .select({
      itemId: items.id,
      availableQuantity: availableSql()
        .mapWith(Number)
        .as('available_quantity'),
    })
    .from(items)
    .leftJoin(onHandByItem, eq(onHandByItem.itemId, items.id))
    .leftJoin(heldByItem, eq(heldByItem.itemId, items.id))
    .leftJoin(remainingDemandByItem, eq(remainingDemandByItem.itemId, items.id))
    .as('available_quantity_by_item');
}

export async function getAvailableQuantities(
  db: Database | DbTransaction,
  params: { itemIds: string[]; excludeJobId?: string },
): Promise<Map<string, number>> {
  if (!params.itemIds.length) {
    return new Map();
  }

  const available = availableQuantityByItemSubquery(db, params.excludeJobId);
  const rows = await db
    .select()
    .from(available)
    .where(inArray(available.itemId, params.itemIds));

  return new Map(rows.map((row) => [row.itemId, row.availableQuantity]));
}
