import { z } from 'zod';

import { updateProductionOrderItemReqSchema } from './update-production-order-item.req.schema.js';

export const updateProductionOrderReqSchema = z.object({
  items: z.array(updateProductionOrderItemReqSchema),
});

export type UpdateProductionOrderReq = z.infer<
  typeof updateProductionOrderReqSchema
>;
