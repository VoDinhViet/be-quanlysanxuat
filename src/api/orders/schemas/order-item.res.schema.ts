import { z } from 'zod';

import { OrderItemStatus } from '../../../database/schemas/index.js';
import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';
import { itemRefResSchema } from '../../items/schemas/item-ref.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';

export const orderItemBaseResSchema = z.object({
  id: z.string(),
  quantity: z.coerce.number(),
  issuedQty: z.coerce.number(),
  productionQuantity: z.coerce.number().nullable(),
  remainingQty: z.coerce.number(),
  unitPrice: z.coerce.number(),
  discountPercent: z.coerce.number(),
  lineTotal: z.coerce.number(),
  note: z.string().nullable(),
  status: z.enum(OrderItemStatus),
  sortOrder: z.coerce.number(),
  item: itemRefResSchema,
  unit: unitRefResSchema,
  imageFile: optionalFileResSchema,
});

export const orderItemResSchema = orderItemBaseResSchema.transform(
  renameFileRelation('image'),
);

export type OrderItemRes = z.infer<typeof orderItemResSchema>;
