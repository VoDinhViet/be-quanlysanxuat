import { z } from 'zod';

import {
  SUMMARY_DEFAULT_LIMIT,
  SUMMARY_MAX_LIMIT,
} from '../../../common/summary/summary.constant.js';
import {
  DEFAULT_PENDING_DELIVERY_DAYS_AHEAD,
  MAX_PENDING_DELIVERY_DAYS_AHEAD,
} from '../outbound-orders-summary.constant.js';

export const getPendingDeliveryOutboundOrdersReqSchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(SUMMARY_MAX_LIMIT)
    .optional()
    .describe(
      `Số dòng tối đa (1-${SUMMARY_MAX_LIMIT}), mặc định ${SUMMARY_DEFAULT_LIMIT}`,
    ),
  daysAhead: z.coerce
    .number()
    .int()
    .min(0)
    .max(MAX_PENDING_DELIVERY_DAYS_AHEAD)
    .optional()
    .describe(
      `Số ngày tới tính từ hôm nay, gồm cả phiếu đã quá ngày giao; mặc định ${DEFAULT_PENDING_DELIVERY_DAYS_AHEAD}`,
    ),
});

export type GetPendingDeliveryOutboundOrdersReq = z.infer<
  typeof getPendingDeliveryOutboundOrdersReqSchema
>;
