import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm';

import { limitOf } from '../../common/summary/summary.dto.js';
import { asText, daysSince } from '../../common/summary/summary.sql.js';
import type { Database } from '../../database/database.type.js';
import {
  purchaseOrderItems,
  purchaseOrders,
  PurchaseOrderStatus,
  purchaseRequestItems,
  purchaseRequests,
  PurchaseRequestStatus,
} from '../../database/schemas/index.js';
import type { GetStuckPurchaseRequestsReq } from './schemas/get-stuck-purchase-requests.req.schema.js';
import type { StuckPurchaseRequestRes } from './schemas/stuck-purchase-request.res.schema.js';

@Injectable()
export class PurchaseRequestsSummaryService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  // Dòng đề nghị còn hiệu lực mà chưa nằm trong đơn mua nào chưa huỷ
  getStuckPurchaseRequests(
    query: GetStuckPurchaseRequestsReq,
  ): Promise<StuckPurchaseRequestRes[]> {
    const orderedRequestLines = this.orderedRequestLines();

    return this.db
      .select({
        id: purchaseRequests.id,
        code: purchaseRequests.code,
        neededDate: asText(purchaseRequests.neededDate),
        daysOverdue: daysSince(purchaseRequests.neededDate),
        unorderedLineCount: sql<number>`count(*)::int`,
        unorderedQuantity: sql<number>`sum(${purchaseRequestItems.quantity})::float8`,
      })
      .from(purchaseRequests)
      .innerJoin(
        purchaseRequestItems,
        eq(purchaseRequestItems.purchaseRequestId, purchaseRequests.id),
      )
      .leftJoin(
        orderedRequestLines,
        eq(orderedRequestLines.purchaseRequestItemId, purchaseRequestItems.id),
      )
      .where(
        and(
          eq(purchaseRequests.status, PurchaseRequestStatus.APPROVED),
          isNull(purchaseRequestItems.cancelledAt),
          isNull(orderedRequestLines.purchaseRequestItemId),
        ),
      )
      .groupBy(
        purchaseRequests.id,
        purchaseRequests.code,
        purchaseRequests.neededDate,
      )
      .orderBy(asc(purchaseRequests.neededDate), asc(purchaseRequests.code))
      .limit(limitOf(query));
  }

  private orderedRequestLines() {
    return this.db
      .select({
        purchaseRequestItemId: purchaseOrderItems.purchaseRequestItemId,
      })
      .from(purchaseOrderItems)
      .innerJoin(
        purchaseOrders,
        eq(purchaseOrders.id, purchaseOrderItems.purchaseOrderId),
      )
      .where(ne(purchaseOrders.status, PurchaseOrderStatus.CANCELLED))
      .as('ordered');
  }
}
