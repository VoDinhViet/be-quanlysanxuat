import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';

import { limitOf } from '../../common/summary/summary.dto.js';
import {
  asNumber,
  asText,
  dateRangeAndStatusConditions,
  daysSince,
  TODAY,
} from '../../common/summary/summary.sql.js';
import { vnTimestamp } from '../../common/utils/time.js';
import type { Database } from '../../database/database.type.js';
import {
  paymentRequests,
  PaymentRequestStatus,
  purchaseOrders,
  suppliers,
} from '../../database/schemas/index.js';
import type { GetOverduePaymentRequestsReq } from './schemas/get-overdue-payment-requests.req.schema.js';
import type { GetPaymentRequestValueSummaryReq } from './schemas/get-payment-request-value-summary.req.schema.js';
import { toVndSql } from '../orders/orders.query.js';
import type { OverduePaymentRequestRes } from './schemas/overdue-payment-request.res.schema.js';
import type { PaymentRequestValueSummaryRes } from './schemas/payment-request-value-summary.res.schema.js';

// PAID và CANCELLED đã xong nên không bao giờ "quá hạn"
const UNPAID_OPEN_STATUSES: PaymentRequestStatus[] = [
  PaymentRequestStatus.DRAFT,
  PaymentRequestStatus.PENDING,
  PaymentRequestStatus.REJECTED,
];

@Injectable()
export class PaymentRequestsSummaryService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  getOverduePaymentRequests(
    query: GetOverduePaymentRequestsReq,
  ): Promise<OverduePaymentRequestRes[]> {
    return this.db
      .select({
        id: paymentRequests.id,
        code: paymentRequests.code,
        supplierName: suppliers.name,
        dueDate: asText(paymentRequests.dueDate),
        daysOverdue: daysSince(paymentRequests.dueDate),
        requestedAmount: asNumber(paymentRequests.requestedAmount),
        currency: purchaseOrders.currency,
      })
      .from(paymentRequests)
      .innerJoin(
        purchaseOrders,
        eq(purchaseOrders.id, paymentRequests.purchaseOrderId),
      )
      .innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
      .where(
        and(
          inArray(paymentRequests.status, UNPAID_OPEN_STATUSES),
          sql`${paymentRequests.dueDate} < ${TODAY}`,
        ),
      )
      .orderBy(asc(paymentRequests.dueDate), asc(paymentRequests.code))
      .limit(limitOf(query));
  }

  getValueSummary(
    query: GetPaymentRequestValueSummaryReq,
  ): Promise<PaymentRequestValueSummaryRes[]> {
    // Gộp nhiều phiếu khác tiền tệ nên quy từng phiếu về VND rồi mới cộng.
    const totalValue = sql<number>`sum(${toVndSql(paymentRequests.requestedAmount, purchaseOrders.exchangeRate)})::float8`;

    return this.db
      .select({
        status: asText(paymentRequests.status),
        requestCount: sql<number>`count(*)::int`,
        totalValue,
      })
      .from(paymentRequests)
      .innerJoin(
        purchaseOrders,
        eq(purchaseOrders.id, paymentRequests.purchaseOrderId),
      )
      .where(
        and(
          ...dateRangeAndStatusConditions(
            vnTimestamp(paymentRequests.createdAt),
            paymentRequests.status,
            query,
          ),
        ),
      )
      .groupBy(paymentRequests.status)
      .orderBy(desc(totalValue), asc(paymentRequests.status));
  }
}
