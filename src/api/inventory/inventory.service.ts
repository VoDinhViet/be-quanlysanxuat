import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  lt,
  sql,
} from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import type { Database } from '../../database/database.type.js';
import {
  inventoryBalances,
  inventoryTransactions,
  items,
} from '../../database/schemas/index.js';
import { reservedQuantitySubquery } from '../inventory-requisitions/inventory-requisitions.query.js';
import { outboundHeldQuantityByItemSubquery } from '../outbound-orders/outbound-orders.query.js';
import type { GetInventoryBalancesReq } from './schemas/get-inventory-balances.req.schema.js';
import type { GetInventoryTransactionsReq } from './schemas/get-inventory-transactions.req.schema.js';
import {
  balanceByItemSubquery,
  openOrderDemandByItemSubquery,
} from './inventory.query.js';
import { z } from 'zod';
import {
  inventoryBalanceResSchema,
  type InventoryBalanceRes,
} from './schemas/inventory-balance.res.schema.js';
import {
  inventoryTransactionResSchema,
  type InventoryTransactionRes,
} from './schemas/inventory-transaction.res.schema.js';

/** Đọc tồn thô theo item + sổ cái + tra cứu nội bộ cho các module khác. List tồn kho thành
 * phẩm/vật tư nằm ở `inventory-products`/`inventory-supplies` (`docs/CODEMAPS/inventory.md`). */
@Injectable()
export class InventoryService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Tồn thô theo mặt hàng. `reservedQuantity` không phải cột của `inventory_balances` mà tính
   * lúc đọc: phiếu lãnh `APPROVED` (SUPPLY) cộng DO `DRAFT`/`PENDING_APPROVAL`/`PENDING_DELIVERY`
   * (FG, giữ từ lúc tạo). Hai nguồn loại trừ nhau theo `items.type` nên cộng thẳng. Xem
   * `docs/CODEMAPS/inventory.md`. */
  async getInventoryBalances(
    query: GetInventoryBalancesReq,
  ): Promise<OffsetPaginatedDto<InventoryBalanceRes>> {
    const requisitionHeld = reservedQuantitySubquery(this.db);
    const outboundHeld = outboundHeldQuantityByItemSubquery(this.db);

    const where = query.itemType
      ? inArray(
          inventoryBalances.itemId,
          this.db
            .select({ id: items.id })
            .from(items)
            .where(eq(items.type, query.itemType)),
        )
      : undefined;

    const rmHeldSql = sql<number>`coalesce(${requisitionHeld.reservedQuantity}, 0)`;
    const fgHeldSql = sql<number>`coalesce(${outboundHeld.heldQuantity}, 0)`;

    // Cộng cả hai ngăn OK/NG: mỗi mã một dòng, `id` của dòng là mã hàng.
    const [balances, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: inventoryBalances.itemId,
          item: getTableColumns(items),
          quantity: sql<number>`sum(${inventoryBalances.quantity})`,
          reservedQuantity:
            sql<number>`(${rmHeldSql}) + (${fgHeldSql})`.mapWith(Number),
          updatedAt: sql<Date>`max(${inventoryBalances.updatedAt})`,
        })
        .from(inventoryBalances)
        .innerJoin(items, eq(items.id, inventoryBalances.itemId))
        .leftJoin(
          requisitionHeld,
          eq(requisitionHeld.itemId, inventoryBalances.itemId),
        )
        .leftJoin(
          outboundHeld,
          eq(outboundHeld.itemId, inventoryBalances.itemId),
        )
        .where(where)
        .groupBy(
          inventoryBalances.itemId,
          items.id,
          requisitionHeld.reservedQuantity,
          outboundHeld.heldQuantity,
        )
        .orderBy(desc(sql`max(${inventoryBalances.updatedAt})`))
        .limit(query.limit)
        .offset(getOffset(query)),
      this.db
        .select({ total: countDistinct(inventoryBalances.itemId) })
        .from(inventoryBalances)
        .where(where),
    ]);

    return new OffsetPaginatedDto(
      z.array(inventoryBalanceResSchema).parse(balances),
      new OffsetPaginationDto(total, query),
    );
  }

  /** Sổ cái — đọc thẳng `inventory_transactions`, chỉ ghi được qua `InventoryPostingService`. */
  async getInventoryTransactions(
    query: GetInventoryTransactionsReq,
  ): Promise<OffsetPaginatedDto<InventoryTransactionRes>> {
    const filtersOf = (table: typeof inventoryTransactions) =>
      and(
        query.itemType
          ? inArray(
              table.itemId,
              this.db
                .select({ id: items.id })
                .from(items)
                .where(eq(items.type, query.itemType)),
            )
          : undefined,
        query.itemId ? eq(table.itemId, query.itemId) : undefined,
        query.type ? eq(table.type, query.type) : undefined,
        query.referenceType
          ? eq(table.referenceType, query.referenceType)
          : undefined,
        query.startDate
          ? gte(table.transactionDate, query.startDate)
          : undefined,
        // Exclusive next-day boundary — `endDate` parses to midnight UTC, `lte` would drop same-day rows.
        query.endDate
          ? lt(
              table.transactionDate,
              new Date(query.endDate.getTime() + 24 * 60 * 60 * 1000),
            )
          : undefined,
      );

    const [entities, [{ total }]] = await Promise.all([
      this.db.query.inventoryTransactions.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        limit: query.limit,
        offset: getOffset(query),
        orderBy: { transactionDate: 'desc', createdAt: 'desc' },
        with: { item: true, creatorBy: true },
      }),
      this.db
        .select({ total: count() })
        .from(inventoryTransactions)
        .where(filtersOf(inventoryTransactions)),
    ]);

    return new OffsetPaginatedDto(
      z.array(inventoryTransactionResSchema).parse(entities),
      new OffsetPaginationDto(total, query),
    );
  }

  /** `excludeOrderId` xem `openOrderDemandByItemSubquery`. Chỉ `ProductionOrdersService` truyền
   * tham số này. Field `reserved` trả ra đây là nhu cầu đơn hàng mở — KHÁC `reserved` của
   * `inventory-products.service.ts` (đã có chứng từ giữ), xem `docs/CODEMAPS/inventory.md`. */
  async getStockLevels(
    itemIds: string[],
    excludeOrderId?: string,
  ): Promise<Map<string, { onHand: number; reserved: number }>> {
    if (!itemIds.length) {
      return new Map();
    }

    const balance = balanceByItemSubquery(this.db);
    const openOrderDemand = openOrderDemandByItemSubquery(
      this.db,
      excludeOrderId,
    );

    const rows = await this.db
      .select({
        itemId: items.id,
        onHand: sql<number>`coalesce(${balance.onHand}, 0)`.mapWith(Number),
        reserved: sql<number>`coalesce(${openOrderDemand.demand}, 0)`.mapWith(
          Number,
        ),
      })
      .from(items)
      .leftJoin(balance, eq(balance.itemId, items.id))
      .leftJoin(openOrderDemand, eq(openOrderDemand.itemId, items.id))
      .where(inArray(items.id, itemIds));

    return new Map(
      rows.map((row) => [
        row.itemId,
        { onHand: row.onHand, reserved: row.reserved },
      ]),
    );
  }
}
