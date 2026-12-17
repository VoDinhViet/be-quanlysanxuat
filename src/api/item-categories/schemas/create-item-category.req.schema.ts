import { z } from 'zod';

export const createItemCategoryReqSchema = z.object({
  code: z.string().trim().min(1).max(50).describe('Category code, e.g. BULONG'),
  name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .describe('Category name, e.g. Bulong'),
  description: z.string().trim().min(1).max(500).optional(),
});

export type CreateItemCategoryReq = z.infer<typeof createItemCategoryReqSchema>;
