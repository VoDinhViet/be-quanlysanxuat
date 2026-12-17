import { z } from 'zod';

import { itemRefResSchema } from '../../items/schemas/item-ref.res.schema.js';

export const inventoryBalanceResSchema = z.object({
  id: z.string(),
  item: itemRefResSchema,
  quantity: z.coerce.number(),
  reservedQuantity: z.coerce.number(),
  updatedAt: z.coerce.date(),
});

export type InventoryBalanceRes = z.infer<typeof inventoryBalanceResSchema>;
