import type { z } from 'zod';

import { orderBaseResSchema } from '../../orders/schemas/order-base.res.schema.js';
import { productionOrderResSchema } from '../../production-orders/schemas/production-order.res.schema.js';

const requisitionOrderResSchema = orderBaseResSchema.pick({
  id: true,
  code: true,
  buyerPoNo: true,
});

export const requisitionProductionOrderResSchema = productionOrderResSchema
  .pick({ id: true, code: true })
  .extend({ order: requisitionOrderResSchema });

export type RequisitionProductionOrderRes = z.infer<
  typeof requisitionProductionOrderResSchema
>;
