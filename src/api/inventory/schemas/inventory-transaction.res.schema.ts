import { z } from 'zod';

import {
  InventoryReferenceType,
  InventoryTransactionType,
} from '../../../database/schemas/index.js';
import { itemRefResSchema } from '../../items/schemas/item-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';

export const inventoryTransactionResSchema = z.object({
  id: z.string(),
  item: itemRefResSchema,
  type: z.enum(InventoryTransactionType),
  quantity: z.coerce.number(),
  referenceType: z.enum(InventoryReferenceType),
  referenceId: z.string(),
  transactionDate: z.coerce.date(),
  creatorBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
});

export type InventoryTransactionRes = z.infer<
  typeof inventoryTransactionResSchema
>;
