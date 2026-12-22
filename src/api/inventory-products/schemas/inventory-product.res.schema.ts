import { z } from 'zod';

import { fileResSchema } from '../../files/schemas/file.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';

export const inventoryProductResSchema = z.object({
  id: z.string(),
  code: z.string(),
  revision: z.string(),
  name: z.string(),
  unit: unitRefResSchema,
  image: fileResSchema.nullable(),
  onHand: z.coerce.number(),
  okOnHand: z.coerce.number(),
  ngOnHand: z.coerce.number(),
  reserved: z.coerce.number(),
  bomDemand: z.coerce.number(),
  available: z.coerce.number(),
});

export type InventoryProductRes = z.infer<typeof inventoryProductResSchema>;
