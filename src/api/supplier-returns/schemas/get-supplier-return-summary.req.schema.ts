import { z } from 'zod';

import {
  ISO_DATE_PATTERN,
  SUMMARY_DEFAULT_LIMIT,
  SUMMARY_MAX_LIMIT,
} from '../../../common/summary/summary.constant.js';
import { InventoryDocumentStatus } from '../../../database/schemas/index.js';
import { SupplierReturnSummaryGroupBy } from '../supplier-returns.constant.js';

export const getSupplierReturnSummaryReqSchema = z.object({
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
    .enum(SupplierReturnSummaryGroupBy)
    .optional()
    .describe('Gom theo trạng thái hoặc theo nhà cung cấp, mặc định status'),
  status: z
    .enum(InventoryDocumentStatus)
    .optional()
    .describe('Chỉ tính phiếu trả ở trạng thái này'),
});

export type GetSupplierReturnSummaryReq = z.infer<
  typeof getSupplierReturnSummaryReqSchema
>;
