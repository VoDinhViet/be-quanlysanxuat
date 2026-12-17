import { z } from 'zod';

import {
  DOCUMENT_CODE_MAX_LENGTH,
  DOCUMENT_CODE_PATTERN,
} from '../../../common/summary/summary.constant.js';

export const getOrderTraceReqSchema = z.object({
  orderCode: z
    .string()
    .trim()
    .min(1)
    .max(DOCUMENT_CODE_MAX_LENGTH)
    .regex(DOCUMENT_CODE_PATTERN, 'Mã chỉ gồm chữ, số, . _ / -')
    .describe('Mã đơn bán (SO) cần truy vết'),
});

export type GetOrderTraceReq = z.infer<typeof getOrderTraceReqSchema>;
