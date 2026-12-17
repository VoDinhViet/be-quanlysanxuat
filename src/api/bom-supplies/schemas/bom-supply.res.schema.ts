import { z } from 'zod';

import { fileResSchema } from '../../files/schemas/file.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';

export const bomSupplyResSchema = z.object({
  id: z.string(),
  itemId: z.string(),
  code: z.string(),
  revision: z.string().nullable(),
  name: z.string(),
  image: fileResSchema.nullable(),
  unit: unitRefResSchema.nullable(),
  quantity: z.coerce.number(),
  note: z.string().nullable(),
});

export type BomSupplyRes = z.infer<typeof bomSupplyResSchema>;
