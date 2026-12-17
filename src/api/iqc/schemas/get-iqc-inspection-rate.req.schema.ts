import { z } from 'zod';

import { SUMMARY_MAX_DAYS } from '../../../common/summary/summary.constant.js';
import { IqcInspectionRateGroupBy } from '../iqc-summary.constant.js';

export const getIqcInspectionRateReqSchema = z.object({
  groupBy: z
    .enum(IqcInspectionRateGroupBy)
    .optional()
    .describe(
      'Cách nhóm số phiếu IQC đã xong: decision, day hoặc supplier; mặc định decision',
    ),
  sinceDays: z.coerce
    .number()
    .int()
    .min(1)
    .max(SUMMARY_MAX_DAYS)
    .optional()
    .describe('Chỉ phiếu IQC xong trong ngần ấy ngày gần đây'),
});

export type GetIqcInspectionRateReq = z.infer<
  typeof getIqcInspectionRateReqSchema
>;
