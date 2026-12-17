import { z } from 'zod';

export const productionJobOperationTypeStatResSchema = z.object({
  type: z.string(),
  operationCount: z.coerce.number(),
});

export type ProductionJobOperationTypeStatRes = z.infer<
  typeof productionJobOperationTypeStatResSchema
>;
