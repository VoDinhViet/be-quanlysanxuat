import { z } from 'zod';

import { TRACE_SUPPLIER_KEYWORD_MAX_LENGTH } from '../traces.constant.js';

export const getSupplierTraceReqSchema = z.object({
  supplier: z
    .string()
    .trim()
    .min(1)
    .max(TRACE_SUPPLIER_KEYWORD_MAX_LENGTH)
    .describe('Mã hoặc một phần tên nhà cung cấp'),
});

export type GetSupplierTraceReq = z.infer<typeof getSupplierTraceReqSchema>;
