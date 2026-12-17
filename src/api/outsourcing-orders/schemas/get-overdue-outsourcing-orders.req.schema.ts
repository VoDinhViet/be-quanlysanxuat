import { z } from 'zod';

import {
  SUMMARY_DEFAULT_LIMIT,
  SUMMARY_MAX_LIMIT,
} from '../../../common/summary/summary.constant.js';

export const getOverdueOutsourcingOrdersReqSchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(SUMMARY_MAX_LIMIT)
    .optional()
    .describe(
      `Số dòng tối đa (1-${SUMMARY_MAX_LIMIT}), mặc định ${SUMMARY_DEFAULT_LIMIT}`,
    ),
});

export type GetOverdueOutsourcingOrdersReq = z.infer<
  typeof getOverdueOutsourcingOrdersReqSchema
>;
