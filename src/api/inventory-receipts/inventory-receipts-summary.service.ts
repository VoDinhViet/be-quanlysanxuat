import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, sql } from 'drizzle-orm';

import {
  asText,
  dateRangeConditions,
} from '../../common/summary/summary.sql.js';
import type { Database } from '../../database/database.type.js';
import {
  inventoryReceipts,
  ReceiptStockKind,
} from '../../database/schemas/index.js';
import type { GetInventoryReceiptStatusStatsReq } from './schemas/get-inventory-receipt-status-stats.req.schema.js';
import { z } from 'zod';
import {
  inventoryReceiptStatusStatResSchema,
  type InventoryReceiptStatusStatRes,
} from './schemas/inventory-receipt-status-stat.res.schema.js';

@Injectable()
export class InventoryReceiptsSummaryService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getReceiptStatusStats(
    query: GetInventoryReceiptStatusStatsReq,
    stockKind: ReceiptStockKind,
  ): Promise<InventoryReceiptStatusStatRes[]> {
    // Ép text để enum Postgres luôn ra chuỗi và sắp xếp ổn định theo tên
    const receiptType = asText(inventoryReceipts.receiptType);
    const status = asText(inventoryReceipts.status);

    const receiptCounts = await this.db
      .select({
        receiptType,
        status,
        receiptCount: sql<number>`count(*)::int`,
      })
      .from(inventoryReceipts)
      .where(
        and(
          eq(inventoryReceipts.stockKind, stockKind),
          ...dateRangeConditions(inventoryReceipts.receiptDate, query),
        ),
      )
      .groupBy(inventoryReceipts.receiptType, inventoryReceipts.status)
      .orderBy(asc(receiptType), asc(status));

    return z.array(inventoryReceiptStatusStatResSchema).parse(receiptCounts);
  }
}
