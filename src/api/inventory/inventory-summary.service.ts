import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import { and, asc, desc, eq, gt, isNull, lt } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

import { limitOf } from '../../common/summary/summary.dto.js';
import { asNumber } from '../../common/summary/summary.sql.js';
import type { Database } from '../../database/database.type.js';
import { inventoryBalances, items } from '../../database/schemas/index.js';
import {
  StockRankingOrder,
  type GetStockRankingReq,
} from './schemas/get-stock-ranking.req.schema.js';
import { StockRankingResDto } from './dto/stock-ranking.res.dto.js';

@Injectable()
export class InventorySummaryService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getStockRanking(
    query: GetStockRankingReq,
  ): Promise<StockRankingResDto[]> {
    const rankedBalances = await this.db
      .select({
        id: items.id,
        code: items.code,
        name: items.name,
        quantity: asNumber(inventoryBalances.quantity),
        minStock: asNumber(items.minStock),
      })
      .from(inventoryBalances)
      .innerJoin(items, eq(items.id, inventoryBalances.itemId))
      .where(and(...this.stockRankingConditions(query)))
      .orderBy(this.quantityOrder(query), asc(items.code))
      .limit(limitOf(query));

    return plainToInstance(StockRankingResDto, rankedBalances, {
      excludeExtraneousValues: true,
    });
  }

  private stockRankingConditions(query: GetStockRankingReq): SQL[] {
    const conditions: SQL[] = [isNull(items.deletedAt)];
    // Dưới mức tối thiểu gồm cả vật tư hết hàng nên không áp bộ lọc còn hàng
    if (query.belowMinStock) {
      return [
        ...conditions,
        gt(items.minStock, 0),
        lt(inventoryBalances.quantity, items.minStock),
      ];
    }
    // Xếp thấp nhất mà không loại dòng hết hàng thì toàn dòng tồn bằng 0, vô nghĩa
    if (query.inStockOnly || query.order === StockRankingOrder.LOWEST) {
      return [...conditions, gt(inventoryBalances.quantity, 0)];
    }

    return conditions;
  }

  private quantityOrder(query: GetStockRankingReq): SQL {
    return query.order === StockRankingOrder.LOWEST
      ? asc(inventoryBalances.quantity)
      : desc(inventoryBalances.quantity);
  }
}
