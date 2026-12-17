import { z } from 'zod';

export const cancelQuotationReqSchema = z.object({
  reason: z.string().trim().min(1).max(1000).describe('Lý do huỷ'),
});

export type CancelQuotationReq = z.infer<typeof cancelQuotationReqSchema>;
