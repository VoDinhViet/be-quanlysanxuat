import { Inject, Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import {
  and,
  count,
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
import { DRIZZLE } from '../../database/database.module.js';
import type { Database } from '../../database/database.type.js';
import {
  inventoryBalances,
  inventoryTransactions,
  items,
} from '../../database/schemas/index.js';
import { reservedQuantitySubquery } from '../inventory-requisitions/inventory-requisitions.query.js';
import { outboundHeldQuantityByItemSubquery } from '../outbound-orders/outbound-orders.query.js';
import { GetInventoryBalancesReqDto } from './dto/get-inventory-balances.req.dto.js';
import { GetInventoryTransactionsReqDto } from './dto/get-inventory-transactions.req.dto.js';
import { InventoryBalanceResDto } from './dto/inventory-balance.res.dto.js';
import { InventoryTransactionResDto } from './dto/inventory-transaction.res.dto.js';
import {
  balanceByItemSubquery,
  openOrderDemandByItemSubquery,
} from './inventory.query.js';

/** Đọc tồn thô theo item + sổ cái + tra cứu nội bộ cho các module khác. List tồn kho thành
 * phẩm/vật tư nằm ở `inventory-products`/`inventory-supplies` (`docs/CODEMAPS/inventory.md`). */
@Injectable()
export class InventoryService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  /** Tồn thô theo mặt hàng. `reservedQuantity` không phải cột của `inventory_balances` mà tính
   * lúc đọc: phiếu lãnh `APPROVED` (SUPPLY) cộng DO `DRAFT`/`PENDING_APPROVAL`/`PENDING_DELIVERY`
   * (FG, giữ từ lúc tạo). Hai nguồn loại trừ nhau theo `items.type` nên cộng thẳng. Xem
   * `docs/CODEMAPS/inventory.md`. */
  async getInventoryBalances(
    reqDto: GetInventoryBalancesReqDto,
  ): Promise<OffsetPaginatedDto<InventoryBalanceResDto>> {
    const requisitionHeld = reservedQuantitySubquery(this.db);
    const outboundHeld = outboundHeldQuantityByItemSubquery(this.db);

    const where = reqDto.itemType
      ? inArray(
          inventoryBalances.itemId,
          this.db
            .select({ id: items.id })
            .from(items)
            .where(eq(items.type, reqDto.itemType)),
        )
      : undefined;

    const rmHeldSql = sql<number>`coalesce(${requisitionHeld.reservedQuantity}, 0)`;
    const fgHeldSql = sql<number>`coalesce(${outboundHeld.heldQuantity}, 0)`;

    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select({
          ...getTableColumns(inventoryBalances),
          item: getTableColumns(items),
          reservedQuantity:
            sql<number>`(${rmHeldSql}) + (${fgHeldSql})`.mapWith(Number),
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
        .orderBy(desc(inventoryBalances.updatedAt))
        .limit(reqDto.limit)
        .offset(reqDto.offset),
      this.db.select({ total: count() }).from(inventoryBalances).where(where),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(InventoryBalanceResDto, rows, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, reqDto),
    );
  }

  /** Sổ cái — đọc thẳng `inventory_transactions`, chỉ ghi được qua `InventoryPostingService`. */
  async getInventoryTransactions(
    reqDto: GetInventoryTransactionsReqDto,
  ): Promise<OffsetPaginatedDto<InventoryTransactionResDto>> {
    const filtersOf = (table: typeof inventoryTransactions) =>
      and(
        reqDto.itemType
          ? inArray(
              table.itemId,
              this.db
                .select({ id: items.id })
                .from(items)
                .where(eq(items.type, reqDto.itemType)),
            )
          : undefined,
        reqDto.itemId ? eq(table.itemId, reqDto.itemId) : undefined,
        reqDto.type ? eq(table.type, reqDto.type) : undefined,
        reqDto.referenceType
          ? eq(table.referenceType, reqDto.referenceType)
          : undefined,
        reqDto.startDate
          ? gte(table.transactionDate, reqDto.startDate)
          : undefined,
        // Exclusive next-day boundary — `endDate` parses to midnight UTC, `lte` would drop same-day rows.
        reqDto.endDate
          ? lt(
              table.transactionDate,
              new Date(reqDto.endDate.getTime() + 24 * 60 * 60 * 1000),
            )
          : undefined,
      );

    const [entities, [{ total }]] = await Promise.all([
      this.db.query.inventoryTransactions.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        limit: reqDto.limit,
        offset: reqDto.offset,
        orderBy: { transactionDate: 'desc', createdAt: 'desc' },
        with: { item: true, creatorBy: true },
      }),
      this.db
        .select({ total: count() })
        .from(inventoryTransactions)
        .where(filtersOf(inventoryTransactions)),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(InventoryTransactionResDto, entities, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, reqDto),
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
