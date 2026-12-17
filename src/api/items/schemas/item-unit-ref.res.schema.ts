import { z } from 'zod';

import { renameFileRelation } from '../../files/schemas/file.res.schema.js';
import { itemBaseResSchema } from './item.res.schema.js';

export const itemUnitRefResSchema = itemBaseResSchema
  .pick({
    id: true,
    code: true,
    revision: true,
    name: true,
    unit: true,
    imageFile: true,
  })
  .transform(renameFileRelation('image'));

export type ItemUnitRefRes = z.infer<typeof itemUnitRefResSchema>;
