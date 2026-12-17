import { Controller, Get, Query } from '@nestjs/common';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { ApiAuth } from '../../decorators/http.decorators.js';
import { Permissions } from '../../decorators/permissions.decorator.js';
import { InventorySummaryService } from './inventory-summary.service.js';
import { InventoryService } from './inventory.service.js';
import {
  getInventoryBalancesReqSchema,
  type GetInventoryBalancesReq,
} from './schemas/get-inventory-balances.req.schema.js';
import {
  getInventoryTransactionsReqSchema,
  type GetInventoryTransactionsReq,
} from './schemas/get-inventory-transactions.req.schema.js';
import {
  getStockRankingReqSchema,
  type GetStockRankingReq,
} from './schemas/get-stock-ranking.req.schema.js';
import type { InventoryBalanceRes } from './schemas/inventory-balance.res.schema.js';
import type { InventoryTransactionRes } from './schemas/inventory-transaction.res.schema.js';
import type { StockRankingRes } from './schemas/stock-ranking.res.schema.js';

@Controller('inventory')
export class InventoryController {
  constructor(
    private readonly inventoryService: InventoryService,
    private readonly inventorySummaryService: InventorySummaryService,
  ) {}

  @Get('balances')
  @Permissions('inventory:read')
  @ApiAuth({
    summary:
      'Tồn thô theo (kho × mặt hàng) — reservedQuantity tính động lúc đọc, không phải cột lưu sẵn',
  })
  getInventoryBalances(
    @Query({ schema: getInventoryBalancesReqSchema })
    query: GetInventoryBalancesReq,
  ): Promise<OffsetPaginatedDto<InventoryBalanceRes>> {
    return this.inventoryService.getInventoryBalances(query);
  }

  @Get('transactions')
  @Permissions('inventory:read')
  @ApiAuth({ summary: 'Sổ cái kho — đọc thẳng inventory_transactions' })
  getInventoryTransactions(
    @Query({ schema: getInventoryTransactionsReqSchema })
    query: GetInventoryTransactionsReq,
  ): Promise<OffsetPaginatedDto<InventoryTransactionRes>> {
    return this.inventoryService.getInventoryTransactions(query);
  }

  @Get('stock-ranking')
  @Permissions('inventory:read')
  @ApiAuth({
    summary:
      'Items ranked by stock quantity (highest, lowest, or below minimum stock)',
  })
  getStockRanking(
    @Query({ schema: getStockRankingReqSchema })
    query: GetStockRankingReq,
  ): Promise<StockRankingRes[]> {
    return this.inventorySummaryService.getStockRanking(query);
  }
}
