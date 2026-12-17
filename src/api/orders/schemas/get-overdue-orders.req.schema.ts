import { z } from 'zod';

import {
  SUMMARY_DEFAULT_LIMIT,
  SUMMARY_MAX_LIMIT,
} from '../../../common/summary/summary.constant.js';
import { OrderStatus } from '../../../database/schemas/index.js';
import { MAX_DUE_WITHIN_DAYS } from '../orders-summary.constant.js';

export const getOverdueOrdersReqSchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(SUMMARY_MAX_LIMIT)
    .optional()
    .describe(
      `Số dòng tối đa (1-${SUMMARY_MAX_LIMIT}), mặc định ${SUMMARY_DEFAULT_LIMIT}`,
    ),
  statuses: z
    .string()
    .transform((value) => value.split(','))
    .pipe(z.array(z.enum(OrderStatus)))
    .optional()
    .describe(
      'Trạng thái coi là chưa xong, mặc định IN_PROGRESS và AWAITING_PRODUCTION',
    ),
  dueWithinDays: z.coerce
    .number()
    .int()
    .min(0)
    .max(MAX_DUE_WITHIN_DAYS)
    .optional()
    .describe(
      '0 là đã trễ hạn; N > 0 gồm cả đơn đến hạn trong N ngày tới. Mặc định 0',
    ),
});

export type GetOverdueOrdersReq = z.infer<typeof getOverdueOrdersReqSchema>;
