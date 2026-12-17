import { z } from 'zod';

import { productionOrderResSchema } from './production-order.res.schema.js';

export const productionOrderRefResSchema = productionOrderResSchema.pick({
  id: true,
  code: true,
});

export type ProductionOrderRefRes = z.infer<typeof productionOrderRefResSchema>;
