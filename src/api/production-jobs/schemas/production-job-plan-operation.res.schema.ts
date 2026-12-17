import { z } from 'zod';

export const productionJobPlanOperationResSchema = z.object({
  key: z.string(),
  code: z.string(),
  name: z.string(),
  bomItemCodes: z.array(z.string()),
  operationIds: z.array(z.string()),
  sortOrder: z.coerce.number(),
  level: z.coerce.number(),
  dueDate: z.coerce.date().nullable().optional(),
});

export type ProductionJobPlanOperationRes = z.infer<
  typeof productionJobPlanOperationResSchema
>;
