import { z } from 'zod';

export const closePurchaseOrderReqSchema = z.object({
  reason: z.string().trim().min(1).max(1000).describe('Lý do đóng sớm'),
});

export type ClosePurchaseOrderReq = z.infer<typeof closePurchaseOrderReqSchema>;
