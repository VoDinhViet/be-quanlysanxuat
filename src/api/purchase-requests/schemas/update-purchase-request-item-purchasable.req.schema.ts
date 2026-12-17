import { z } from 'zod';

export const updatePurchaseRequestItemPurchasableReqSchema = z.object({
  requiresPurchase: z.boolean().describe('true: Cần mua, false: Không mua'),
});

export type UpdatePurchaseRequestItemPurchasableReq = z.infer<
  typeof updatePurchaseRequestItemPurchasableReqSchema
>;
