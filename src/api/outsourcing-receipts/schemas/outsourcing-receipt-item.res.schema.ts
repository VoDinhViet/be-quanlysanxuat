import { z } from 'zod';

import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';
import { itemRefResSchema } from '../../items/schemas/item-ref.res.schema.js';
import { outsourcingOrderRefResSchema } from '../../outsourcing-orders/schemas/outsourcing-order-ref.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';

export const outsourcingReceiptItemBaseResSchema = z.object({
  id: z.string(),
  outsourcingOrder: outsourcingOrderRefResSchema,
  itemCode: z.string(),
  itemName: z.string(),
  item: itemRefResSchema.nullable(),
  imageFile: optionalFileResSchema,
  unit: unitRefResSchema.nullable(),
  operationCode: z.string(),
  operationName: z.string(),
  quantity: z.coerce.number(),
  returnedQuantity: z.coerce.number(),
  weight: z.coerce.number().nullable(),
  area: z.coerce.number().nullable(),
  note: z.string().nullable(),
});

export const outsourcingReceiptItemResSchema =
  outsourcingReceiptItemBaseResSchema.transform(renameFileRelation('image'));

export type OutsourcingReceiptItemRes = z.infer<
  typeof outsourcingReceiptItemResSchema
>;
