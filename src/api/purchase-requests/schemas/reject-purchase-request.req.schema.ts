import { z } from 'zod';

export const rejectPurchaseRequestReqSchema = z.object({
  reason: z.string().trim().min(1).max(1000).describe('Lý do từ chối'),
});

export type RejectPurchaseRequestReq = z.infer<
  typeof rejectPurchaseRequestReqSchema
>;
