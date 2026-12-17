import { z } from 'zod';

import { itemBaseResSchema } from './item.res.schema.js';

export const itemOptionResSchema = itemBaseResSchema.pick({
  id: true,
  code: true,
  revision: true,
  name: true,
});

export type ItemOptionRes = z.infer<typeof itemOptionResSchema>;
