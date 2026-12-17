import { z } from 'zod';

export const createProductionJobNoteReqSchema = z.object({
  content: z.string().trim().min(1).max(1000).describe('Nội dung ghi chú'),
});

export type CreateProductionJobNoteReq = z.infer<
  typeof createProductionJobNoteReqSchema
>;
