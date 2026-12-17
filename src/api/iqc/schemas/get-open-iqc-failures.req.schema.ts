import { z } from 'zod';

import {
  SUMMARY_DEFAULT_LIMIT,
  SUMMARY_MAX_DAYS,
  SUMMARY_MAX_LIMIT,
} from '../../../common/summary/summary.constant.js';

export const getOpenIqcFailuresReqSchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(SUMMARY_MAX_LIMIT)
    .optional()
    .describe(
      `Số dòng tối đa (1-${SUMMARY_MAX_LIMIT}), mặc định ${SUMMARY_DEFAULT_LIMIT}`,
    ),
  minAgeDays: z.coerce
    .number()
    .int()
    .min(0)
    .max(SUMMARY_MAX_DAYS)
    .optional()
    .describe('Chỉ phiếu tồn ít nhất ngần ấy ngày, mặc định 0'),
});

export type GetOpenIqcFailuresReq = z.infer<typeof getOpenIqcFailuresReqSchema>;
