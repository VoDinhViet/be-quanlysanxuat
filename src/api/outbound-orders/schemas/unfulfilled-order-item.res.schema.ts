import { z } from 'zod';

import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';
import { businessPartnerRefResSchema } from '../../business-partners/schemas/business-partner-ref.res.schema.js';
import { orderBaseResSchema } from '../../orders/schemas/order-base.res.schema.js';
import { itemRefResSchema } from '../../items/schemas/item-ref.res.schema.js';
import { productionJobRefResSchema } from '../../production-jobs/schemas/production-job-ref.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';

const unfulfilledOrderRefResSchema = orderBaseResSchema.pick({
  id: true,
  code: true,
  buyerPoNo: true,
});

export const unfulfilledOrderItemBaseResSchema = z.object({
  orderItemId: z.string(),
  partner: businessPartnerRefResSchema,
  order: unfulfilledOrderRefResSchema,
  job: productionJobRefResSchema.nullable(),
  item: itemRefResSchema,
  imageFile: optionalFileResSchema,
  revision: z.string().optional(),
  unit: unitRefResSchema,
  orderedQuantity: z.coerce.number(),
  issuedQuantity: z.coerce.number(),
  onHandQuantity: z.coerce.number(),
  heldQuantity: z.coerce.number(),
  availableQuantity: z.coerce.number(),
});

export const unfulfilledOrderItemResSchema =
  unfulfilledOrderItemBaseResSchema.transform(renameFileRelation('image'));

export type UnfulfilledOrderItemRes = z.infer<
  typeof unfulfilledOrderItemResSchema
>;
