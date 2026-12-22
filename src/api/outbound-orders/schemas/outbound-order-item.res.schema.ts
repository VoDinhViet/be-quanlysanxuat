import { z } from 'zod';

import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';
import { orderBaseResSchema } from '../../orders/schemas/order-base.res.schema.js';
import { itemRefResSchema } from '../../items/schemas/item-ref.res.schema.js';
import { productionJobRefResSchema } from '../../production-jobs/schemas/production-job-ref.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';

// Màn chi tiết DO in số PO của khách (`buyerPoNo`) ở cột "PO / Job", không in mã SO.
const outboundOrderItemOrderRefResSchema = orderBaseResSchema.pick({
  id: true,
  code: true,
  buyerPoNo: true,
});

export const outboundOrderItemBaseResSchema = z.object({
  id: z.string(),
  order: outboundOrderItemOrderRefResSchema,
  orderItemId: z.string(),
  productionJob: productionJobRefResSchema.nullable(),
  item: itemRefResSchema,
  imageFile: optionalFileResSchema,
  revision: z.string().optional(),
  unit: unitRefResSchema,
  quantity: z.coerce.number(),
  ngQuantity: z.coerce.number(),
  note: z.string().nullable(),
  orderedQuantity: z.coerce.number(),
  issuedQuantity: z.coerce.number(),
  onHandQuantity: z.coerce.number(),
  heldQuantity: z.coerce.number(),
  availableQuantity: z.coerce.number(),
});

export const outboundOrderItemResSchema =
  outboundOrderItemBaseResSchema.transform(renameFileRelation('image'));

export type OutboundOrderItemRes = z.infer<typeof outboundOrderItemResSchema>;
