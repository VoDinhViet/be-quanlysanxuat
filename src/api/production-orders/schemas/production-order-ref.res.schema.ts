import { z } from 'zod';

import { productionOrderResSchema } from './production-order.res.schema.js';

export const productionOrderRefResSchema = productionOrderResSchema
  .pick({ id: true, code: true })
  .extend({ buyerPoNo: z.string().nullish() });

export type ProductionOrderRefRes = z.infer<typeof productionOrderRefResSchema>;
