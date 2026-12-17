import { z } from 'zod';

import {
  SUMMARY_MAX_DAYS,
  SUMMARY_DEFAULT_LIMIT,
  SUMMARY_MAX_LIMIT,
} from '../../../common/summary/summary.constant.js';

export const getLateProductionJobOperationsReqSchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(SUMMARY_MAX_LIMIT)
    .optional()
    .describe(
      `Số dòng tối đa (1-${SUMMARY_MAX_LIMIT}), mặc định ${SUMMARY_DEFAULT_LIMIT}`,
    ),
  staleDays: z.coerce
    .number()
    .int()
    .min(1)
    .max(SUMMARY_MAX_DAYS)
    .optional()
    .describe(
      'Chỉ công đoạn không có báo cáo tiến độ trong ngần ấy ngày (hoặc chưa từng báo cáo)',
    ),
});

export type GetLateProductionJobOperationsReq = z.infer<
  typeof getLateProductionJobOperationsReqSchema
>;
