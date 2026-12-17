import { z } from 'zod';

import {
  SUMMARY_MAX_DAYS,
  SUMMARY_MAX_LIMIT,
  SUMMARY_DEFAULT_LIMIT,
} from '../../../common/summary/summary.constant.js';
import {
  DEFAULT_FAIL_RATE_SINCE_DAYS,
  DEFAULT_MIN_INSPECTIONS,
  MAX_MIN_INSPECTIONS,
} from '../iqc-summary.constant.js';

export const getIqcSupplierFailRateReqSchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(SUMMARY_MAX_LIMIT)
    .optional()
    .describe(
      `Số dòng tối đa (1-${SUMMARY_MAX_LIMIT}), mặc định ${SUMMARY_DEFAULT_LIMIT}`,
    ),
  sinceDays: z.coerce
    .number()
    .int()
    .min(1)
    .max(SUMMARY_MAX_DAYS)
    .optional()
    .describe(
      `Chỉ phiếu kiểm xong trong ngần ấy ngày gần đây, mặc định ${DEFAULT_FAIL_RATE_SINCE_DAYS}`,
    ),
  minInspections: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_MIN_INSPECTIONS)
    .optional()
    .describe(
      `Bỏ nhà cung cấp có quá ít lần kiểm, mặc định ${DEFAULT_MIN_INSPECTIONS}`,
    ),
});

export type GetIqcSupplierFailRateReq = z.infer<
  typeof getIqcSupplierFailRateReqSchema
>;
