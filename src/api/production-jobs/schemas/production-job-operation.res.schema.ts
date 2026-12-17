import { z } from 'zod';

import { OperationType } from '../../../database/schemas/index.js';

export const productionJobOperationResSchema = z.object({
  id: z.string(),
  operationId: z.string().nullable(),
  code: z.string(),
  name: z.string(),
  type: z.enum(OperationType),
  sortOrder: z.coerce.number(),
  note: z.string().nullable(),
  completedQuantity: z.coerce.number(),
  rejectedQuantity: z.coerce.number(),
  completedDate: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
});

export type ProductionJobOperationRes = z.infer<
  typeof productionJobOperationResSchema
>;
