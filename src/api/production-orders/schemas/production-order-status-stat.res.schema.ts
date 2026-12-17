import { z } from 'zod';

export const productionOrderStatusStatResSchema = z.object({
  status: z.string(),
  productionOrderCount: z.coerce.number(),
});

export type ProductionOrderStatusStatRes = z.infer<
  typeof productionOrderStatusStatResSchema
>;
