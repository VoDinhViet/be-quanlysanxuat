import { z } from 'zod';

import { orderBaseResSchema } from './order-base.res.schema.js';

export const orderSummaryResSchema = orderBaseResSchema.pick({
  id: true,
  code: true,
  partner: true,
  orderDate: true,
  dueDate: true,
  buyerPoNo: true,
  note: true,
});

export type OrderSummaryRes = z.infer<typeof orderSummaryResSchema>;
