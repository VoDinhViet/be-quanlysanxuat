import { z } from 'zod';

export const updatePurchaseRequestNoteReqSchema = z.object({
  note: z.string().trim().min(1).max(1000).nullable(),
});

export type UpdatePurchaseRequestNoteReq = z.infer<
  typeof updatePurchaseRequestNoteReqSchema
>;
