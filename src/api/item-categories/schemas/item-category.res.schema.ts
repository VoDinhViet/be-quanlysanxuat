import { z } from 'zod';

export const itemCategoryResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  updatedAt: z.coerce.date(),
});

export type ItemCategoryRes = z.infer<typeof itemCategoryResSchema>;
