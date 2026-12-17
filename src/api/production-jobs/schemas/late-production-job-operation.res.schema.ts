import { z } from 'zod';

export const lateProductionJobOperationResSchema = z.object({
  orderCode: z.string(),
  jobCode: z.string(),
  operationName: z.string(),
  dueDate: z.string(),
  daysOverdue: z.coerce.number(),
  completedQuantity: z.coerce.number(),
  jobQuantity: z.coerce.number(),
});

export type LateProductionJobOperationRes = z.infer<
  typeof lateProductionJobOperationResSchema
>;
