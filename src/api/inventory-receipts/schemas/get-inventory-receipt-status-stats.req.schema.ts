import { z } from 'zod';

import { ISO_DATE_PATTERN } from '../../../common/summary/summary.constant.js';

export const getInventoryReceiptStatusStatsReqSchema = z.object({
  startDate: z
    .string()
    .trim()
    .regex(ISO_DATE_PATTERN, 'phải có dạng YYYY-MM-DD')
    .optional()
    .describe('Từ ngày (YYYY-MM-DD), gồm cả ngày này'),
  endDate: z
    .string()
    .trim()
    .regex(ISO_DATE_PATTERN, 'phải có dạng YYYY-MM-DD')
    .optional()
    .describe('Đến ngày (YYYY-MM-DD), gồm cả ngày này'),
});

export type GetInventoryReceiptStatusStatsReq = z.infer<
  typeof getInventoryReceiptStatusStatsReqSchema
>;
