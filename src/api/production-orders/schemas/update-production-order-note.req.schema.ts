import { z } from 'zod';

export const updateProductionOrderNoteReqSchema = z.object({
  note: z.string().trim().min(1).max(1000).nullable(),
});

export type UpdateProductionOrderNoteReq = z.infer<
  typeof updateProductionOrderNoteReqSchema
>;
