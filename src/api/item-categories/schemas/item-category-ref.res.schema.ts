import { z } from 'zod';

import { itemCategoryResSchema } from './item-category.res.schema.js';

export const itemCategoryRefResSchema = itemCategoryResSchema.pick({
  id: true,
  code: true,
  name: true,
});

export type ItemCategoryRefRes = z.infer<typeof itemCategoryRefResSchema>;
