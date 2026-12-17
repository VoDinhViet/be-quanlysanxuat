import { z } from 'zod';

import { itemUnitRefResSchema } from '../../items/schemas/item-unit-ref.res.schema.js';
import { purchaseRequestRefResSchema } from './purchase-request-ref.res.schema.js';

export const purchaseRequestItemRefResSchema = z.object({
  id: z.string(),
  quantity: z.coerce.number(),
  note: z.string().nullable(),
  purchaseRequest: purchaseRequestRefResSchema,
  item: itemUnitRefResSchema,
});

export type PurchaseRequestItemRefRes = z.infer<
  typeof purchaseRequestItemRefResSchema
>;
