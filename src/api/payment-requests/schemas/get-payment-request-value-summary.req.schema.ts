import { z } from 'zod';

import { ISO_DATE_PATTERN } from '../../../common/summary/summary.constant.js';
import { PaymentRequestStatus } from '../../../database/schemas/index.js';

export const getPaymentRequestValueSummaryReqSchema = z.object({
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
  status: z
    .enum(PaymentRequestStatus)
    .optional()
    .describe(
      'Chỉ tính yêu cầu ở trạng thái này, bỏ trống thì trả mọi trạng thái',
    ),
});

export type GetPaymentRequestValueSummaryReq = z.infer<
  typeof getPaymentRequestValueSummaryReqSchema
>;
