import { z } from 'zod';

import { createQuotationItemReqSchema } from './create-quotation-item.req.schema.js';

export const updateQuotationReqSchema = z.object({
  note: z.string().trim().min(1).max(1000).nullable().optional(),
  exchangeRate: z
    .number()
    .min(0.000001)
    .optional()
    .describe('VND cho 1 USD; bắt buộc khi có giá báo bằng USD'),
  items: z.array(createQuotationItemReqSchema),
});

export type UpdateQuotationReq = z.infer<typeof updateQuotationReqSchema>;
