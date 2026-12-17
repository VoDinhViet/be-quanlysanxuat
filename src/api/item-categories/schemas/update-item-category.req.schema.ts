import { z } from 'zod';

export const updateItemCategoryReqSchema = z.object({
  code: z.string().trim().min(1).max(50).optional().describe('Category code'),
  name: z.string().trim().min(1).max(255).optional().describe('Category name'),
  description: z.string().trim().min(1).max(500).nullable().optional(),
});

export type UpdateItemCategoryReq = z.infer<typeof updateItemCategoryReqSchema>;
