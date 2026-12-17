import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import { and, asc, eq, sql } from 'drizzle-orm';

import { limitOf } from '../../common/summary/summary.dto.js';
import { asText, TODAY } from '../../common/summary/summary.sql.js';
import type { Database } from '../../database/database.type.js';
import {
  businessPartners,
  outboundOrders,
  OutboundOrderStatus,
} from '../../database/schemas/index.js';
import type { GetPendingDeliveryOutboundOrdersReq } from './schemas/get-pending-delivery-outbound-orders.req.schema.js';
import { PendingDeliveryOutboundOrderResDto } from './dto/pending-delivery-outbound-order.res.dto.js';
import { DEFAULT_PENDING_DELIVERY_DAYS_AHEAD } from './outbound-orders-summary.constant.js';

@Injectable()
export class OutboundOrdersSummaryService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getPendingDeliveryOutboundOrders(
    query: GetPendingDeliveryOutboundOrdersReq,
  ): Promise<PendingDeliveryOutboundOrderResDto[]> {
    const daysAhead = query.daysAhead ?? DEFAULT_PENDING_DELIVERY_DAYS_AHEAD;

    const pendingOutboundOrders = await this.db
      .select({
        id: outboundOrders.id,
        code: outboundOrders.code,
        partnerName: businessPartners.name,
        fulfillmentDate: asText(outboundOrders.fulfillmentDate),
        daysRemaining: sql<number>`(${outboundOrders.fulfillmentDate} - ${TODAY})::int`,
      })
      .from(outboundOrders)
      .innerJoin(
        businessPartners,
        eq(businessPartners.id, outboundOrders.partnerId),
      )
      .where(
        and(
          eq(outboundOrders.status, OutboundOrderStatus.PENDING_DELIVERY),
          sql`${outboundOrders.fulfillmentDate} <= ${TODAY} + ${daysAhead}::int`,
        ),
      )
      .orderBy(asc(outboundOrders.fulfillmentDate), asc(outboundOrders.code))
      .limit(limitOf(query));

    return plainToInstance(
      PendingDeliveryOutboundOrderResDto,
      pendingOutboundOrders,
      { excludeExtraneousValues: true },
    );
  }
}
