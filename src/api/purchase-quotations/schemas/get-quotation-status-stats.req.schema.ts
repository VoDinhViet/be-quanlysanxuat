import { z } from 'zod';

import { ISO_DATE_PATTERN } from '../../../common/summary/summary.constant.js';

export const getQuotationStatusStatsReqSchema = z.object({
  startDate: z
    .string()
    .trim()
    .min(1)
    .regex(ISO_DATE_PATTERN, 'startDate phải có dạng YYYY-MM-DD')
    .optional()
    .describe('Từ ngày (YYYY-MM-DD), gồm cả ngày này'),
  endDate: z
    .string()
    .trim()
    .min(1)
    .regex(ISO_DATE_PATTERN, 'endDate phải có dạng YYYY-MM-DD')
    .optional()
    .describe('Đến ngày (YYYY-MM-DD), gồm cả ngày này'),
});

export type GetQuotationStatusStatsReq = z.infer<
  typeof getQuotationStatusStatsReqSchema
>;
