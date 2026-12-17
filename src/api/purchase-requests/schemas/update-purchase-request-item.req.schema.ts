import { z } from 'zod';

export const updatePurchaseRequestItemReqSchema = z.object({
  quantity: z.number().positive().optional().describe('SL đề xuất'),
  note: z.string().trim().min(1).max(500).nullable().optional(),
});

export type UpdatePurchaseRequestItemReq = z.infer<
  typeof updatePurchaseRequestItemReqSchema
>;
