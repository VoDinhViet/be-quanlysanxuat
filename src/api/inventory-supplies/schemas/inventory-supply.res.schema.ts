import { z } from 'zod';

import { fileResSchema } from '../../files/schemas/file.res.schema.js';
import { itemCategoryRefResSchema } from '../../item-categories/schemas/item-category-ref.res.schema.js';
import { supplierRefResSchema } from '../../suppliers/schemas/supplier-ref.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';

export const inventorySupplyResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  unit: unitRefResSchema,
  itemCategory: itemCategoryRefResSchema.nullable(),
  supplier: supplierRefResSchema.nullable(),
  image: fileResSchema.nullable(),
  onHand: z.coerce.number(),
  reserved: z.coerce.number(),
  bomDemand: z.coerce.number(),
  available: z.coerce.number(),
  minStock: z.coerce.number(),
});

export type InventorySupplyRes = z.infer<typeof inventorySupplyResSchema>;
