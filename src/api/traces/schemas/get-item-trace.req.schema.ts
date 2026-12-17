import { z } from 'zod';

import {
  DOCUMENT_CODE_MAX_LENGTH,
  DOCUMENT_CODE_PATTERN,
} from '../../../common/summary/summary.constant.js';

export const getItemTraceReqSchema = z.object({
  itemCode: z
    .string()
    .trim()
    .min(1)
    .max(DOCUMENT_CODE_MAX_LENGTH)
    .regex(DOCUMENT_CODE_PATTERN, 'Mã chỉ gồm chữ, số, . _ / -')
    .describe('Mã vật tư hoặc sản phẩm'),
});

export type GetItemTraceReq = z.infer<typeof getItemTraceReqSchema>;
