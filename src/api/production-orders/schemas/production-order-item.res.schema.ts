import { z } from 'zod';

import { orderItemRefResSchema } from '../../orders/schemas/order-item-ref.res.schema.js';

export const productionOrderItemResSchema = z.object({
  orderItemId: z.string(),
  item: orderItemRefResSchema,
  revision: z.string().optional(),
  orderQty: z.coerce.number(),
  onHandQty: z.coerce.number(),
  availableQty: z.coerce.number(),
  quantity: z.coerce.number(),
  ngPercent: z.coerce.number(),
  ngQuantity: z.coerce.number().nullable(),
  fromStockQty: z.coerce.number(),
});

export type ProductionOrderItemRes = z.infer<
  typeof productionOrderItemResSchema
>;
