import { z } from 'zod';

import {
  ISO_DATE_PATTERN,
  SUMMARY_DEFAULT_LIMIT,
  SUMMARY_MAX_LIMIT,
} from '../../../common/summary/summary.constant.js';
import { ProductionJobStatus } from '../../../database/schemas/index.js';

export const getProductionJobItemSummaryReqSchema = z.object({
  startDate: z
    .string()
    .trim()
    .regex(ISO_DATE_PATTERN, 'startDate phải có dạng YYYY-MM-DD')
    .optional()
    .describe('Từ ngày (YYYY-MM-DD), gồm cả ngày này'),
  endDate: z
    .string()
    .trim()
    .regex(ISO_DATE_PATTERN, 'endDate phải có dạng YYYY-MM-DD')
    .optional()
    .describe('Đến ngày (YYYY-MM-DD), gồm cả ngày này'),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(SUMMARY_MAX_LIMIT)
    .optional()
    .describe(
      `Số dòng tối đa (1-${SUMMARY_MAX_LIMIT}), mặc định ${SUMMARY_DEFAULT_LIMIT}`,
    ),
  status: z
    .enum(ProductionJobStatus)
    .optional()
    .describe('Chỉ JOB ở trạng thái này, mặc định COMPLETED'),
});

export type GetProductionJobItemSummaryReq = z.infer<
  typeof getProductionJobItemSummaryReqSchema
>;
