import { z } from 'zod';

import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';
import { itemFileResSchema } from '../../items/schemas/item-file.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';

export const orderItemRefBaseResSchema = z.object({
  id: z.string(),
  code: z.string(),
  revision: z.string().optional(),
  name: z.string(),
  unit: unitRefResSchema,
  imageFile: optionalFileResSchema,
  files: z.array(itemFileResSchema).optional(),
});

export const orderItemRefResSchema = orderItemRefBaseResSchema.transform(
  renameFileRelation('image'),
);

export type OrderItemRefRes = z.infer<typeof orderItemRefResSchema>;
