import { z } from 'zod';

export const createPurchaseRequestItemReqSchema = z.object({
  itemId: z.uuid().describe('Id vật tư — bắt buộc type = SUPPLY'),
  quantity: z.number().positive().describe('SL đề xuất'),
  note: z.string().trim().min(1).max(500).nullable().optional(),
});

export type CreatePurchaseRequestItemReq = z.infer<
  typeof createPurchaseRequestItemReqSchema
>;
