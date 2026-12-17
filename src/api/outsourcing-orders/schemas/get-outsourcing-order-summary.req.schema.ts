import { z } from 'zod';

import {
  ISO_DATE_PATTERN,
  SUMMARY_DEFAULT_LIMIT,
  SUMMARY_MAX_LIMIT,
} from '../../../common/summary/summary.constant.js';
import { OutsourcingOrderStatus } from '../../../database/schemas/index.js';
import { OutsourcingOrderSummaryGroupBy } from '../outsourcing-orders.constant.js';

export const getOutsourcingOrderSummaryReqSchema = z.object({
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
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(SUMMARY_MAX_LIMIT)
    .optional()
    .describe(
      `Số dòng tối đa (1-${SUMMARY_MAX_LIMIT}), mặc định ${SUMMARY_DEFAULT_LIMIT}`,
    ),
  groupBy: z
    .enum(OutsourcingOrderSummaryGroupBy)
    .optional()
    .describe('Gom theo trạng thái hoặc nhà cung cấp, mặc định status'),
  status: z
    .enum(OutsourcingOrderStatus)
    .optional()
    .describe('Chỉ phiếu ở trạng thái này'),
});

export type GetOutsourcingOrderSummaryReq = z.infer<
  typeof getOutsourcingOrderSummaryReqSchema
>;
