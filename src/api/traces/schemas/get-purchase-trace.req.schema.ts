import { z } from 'zod';

import {
  DOCUMENT_CODE_MAX_LENGTH,
  DOCUMENT_CODE_PATTERN,
} from '../../../common/summary/summary.constant.js';

export const getPurchaseTraceReqSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1)
    .max(DOCUMENT_CODE_MAX_LENGTH)
    .regex(DOCUMENT_CODE_PATTERN, 'Mã chỉ gồm chữ, số, . _ / -')
    .describe(
      'Mã đề nghị mua, đơn mua (DMH), phiếu nhập, phiếu kiểm IQC, phiếu trả nhà cung cấp hoặc đề nghị thanh toán',
    ),
});

export type GetPurchaseTraceReq = z.infer<typeof getPurchaseTraceReqSchema>;
