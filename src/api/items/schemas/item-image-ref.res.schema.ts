import { z } from 'zod';

import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';
import { itemRefResSchema } from './item-ref.res.schema.js';

export const itemImageRefBaseResSchema = itemRefResSchema.extend({
  imageFile: optionalFileResSchema,
});

export const itemImageRefResSchema = itemImageRefBaseResSchema.transform(
  renameFileRelation('image'),
);

export type ItemImageRefRes = z.infer<typeof itemImageRefResSchema>;
