import { asc, eq, inArray, sql, type SQL } from 'drizzle-orm';

import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  inventoryBalances,
  productionJobIssues,
  productionJobs,
  StockQualityStatus,
} from '../../database/schemas/index.js';

/** Khoá (`FOR UPDATE`) mọi dòng `inventory_balances` (cả hai ngăn OK/NG) của `itemIds`, sort tăng
 * dần theo (`itemId`, `qualityStatus`) — thứ tự khoá cố định để hai chứng từ chồng vật tư (phiếu
 * lãnh, DO) không deadlock. Mã chưa có dòng tồn thì `FOR UPDATE` không khoá được gì — vô hại:
 * `Tồn = 0` nên bước validate ngay sau đó chặn với mọi SL dương, không có gì để đọc lệch. Một mã
 * có thể trả hai dòng (OK và NG): nơi cần tồn tổng của mã tự cộng. Dùng chung cho
 * `inventory-requisitions`, `outbound-orders` và `InventoryPostingService`. */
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

/** Tồn hiện tại theo item — bản rút gọn của `balanceByItemSubquery`, không có nhánh `asOfDate`
 * vì các nơi gọi luôn đọc tồn hiện tại. */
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

/** Tồn hiện tại của đúng `itemIds`; vật tư chưa có dòng tồn vắng trong `Map` (coi là 0). Dùng cho
 * relational query không join được `onHandQuantityByItemSubquery`. */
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

/** Nhu cầu vật tư của đúng Job liên quan, hoặc mọi Job của LSX nếu không có Job cụ thể — dùng
 * `sql\`false\`` thay vì join có điều kiện để câu lệnh luôn chỉ một hình dạng. Không có cả hai
 * scope → subquery rỗng, nơi gọi `coalesce` về 0. */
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

/** 3 cột số spread vào `.select()` — `fromStock` không lưu ở đâu, luôn tính lại lúc đọc. Không có
 * cột "khả dụng": xem `availableQuantityByItemSubquery` (`available-quantity.query.ts`). */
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
