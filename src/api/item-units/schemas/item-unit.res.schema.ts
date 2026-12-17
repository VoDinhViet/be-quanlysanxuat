import { z } from 'zod';

import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';

export const itemUnitResSchema = z.object({
  id: z.string(),
  unit: unitRefResSchema,
  conversionFactor: z.coerce.number(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type ItemUnitRes = z.infer<typeof itemUnitResSchema>;
