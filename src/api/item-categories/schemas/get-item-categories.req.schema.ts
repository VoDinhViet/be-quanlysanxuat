import { z } from 'zod';

export const getItemCategoriesReqSchema = z.object({
  q: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Search on code or name (accent-insensitive)'),
});

export type GetItemCategoriesReq = z.infer<typeof getItemCategoriesReqSchema>;
