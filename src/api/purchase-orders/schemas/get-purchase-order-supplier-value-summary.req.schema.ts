import { z } from 'zod';

import {
  ISO_DATE_PATTERN,
  SUMMARY_DEFAULT_LIMIT,
  SUMMARY_MAX_LIMIT,
} from '../../../common/summary/summary.constant.js';
import { PurchaseOrderStatus } from '../../../database/schemas/index.js';

export const getPurchaseOrderSupplierValueSummaryReqSchema = z.object({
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
    .enum(PurchaseOrderStatus)
    .optional()
    .describe('Trạng thái đơn mua cần cộng giá trị, mặc định ORDERED'),
});

export type GetPurchaseOrderSupplierValueSummaryReq = z.infer<
  typeof getPurchaseOrderSupplierValueSummaryReqSchema
>;
