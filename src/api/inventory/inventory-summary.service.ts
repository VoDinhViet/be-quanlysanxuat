import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, gt, isNull, lt } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

import { limitOf } from '../../common/summary/summary.dto.js';
import { asNumber } from '../../common/summary/summary.sql.js';
import type { Database } from '../../database/database.type.js';
import { items } from '../../database/schemas/index.js';
import { balanceByItemSubquery } from './inventory.query.js';
import {
  StockRankingOrder,
  type GetStockRankingReq,
} from './schemas/get-stock-ranking.req.schema.js';
import { z } from 'zod';
import {
  stockRankingResSchema,
  type StockRankingRes,
} from './schemas/stock-ranking.res.schema.js';

@Injectable()
export class InventorySummaryService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getStockRanking(query: GetStockRankingReq): Promise<StockRankingRes[]> {
    // Tồn cộng cả hai ngăn OK/NG: một mã chỉ xuất hiện một lần trong xếp hạng.
    const stock = balanceByItemSubquery(this.db);
    const rankedBalances = await this.db
      .select({
        id: items.id,
        code: items.code,
        name: items.name,
        quantity: asNumber(stock.onHand),
        minStock: asNumber(items.minStock),
      })
      .from(stock)
      .innerJoin(items, eq(items.id, stock.itemId))
      .where(and(...this.stockRankingConditions(query, stock)))
      .orderBy(this.quantityOrder(query, stock), asc(items.code))
      .limit(limitOf(query));

    return z.array(stockRankingResSchema).parse(rankedBalances);
  }

  private stockRankingConditions(
    query: GetStockRankingReq,
    stock: ReturnType<typeof balanceByItemSubquery>,
  ): SQL[] {
    const conditions: SQL[] = [isNull(items.deletedAt)];
    // Dưới mức tối thiểu gồm cả vật tư hết hàng nên không áp bộ lọc còn hàng
    if (query.belowMinStock) {
      return [
        ...conditions,
        gt(items.minStock, 0),
        lt(stock.onHand, items.minStock),
      ];
    }
    // Xếp thấp nhất mà không loại dòng hết hàng thì toàn dòng tồn bằng 0, vô nghĩa
    if (query.inStockOnly || query.order === StockRankingOrder.LOWEST) {
      return [...conditions, gt(stock.onHand, 0)];
    }

    return conditions;
  }

  private quantityOrder(
    query: GetStockRankingReq,
    stock: ReturnType<typeof balanceByItemSubquery>,
  ): SQL {
    if (query.order === StockRankingOrder.LOWEST) {
      return asc(stock.onHand);
    }
    return desc(stock.onHand);
  }
}
