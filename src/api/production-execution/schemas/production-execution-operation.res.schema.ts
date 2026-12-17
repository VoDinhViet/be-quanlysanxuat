import { z } from 'zod';

import { OperationType } from '../../../database/schemas/index.js';

export const productionExecutionOperationResSchema = z.object({
  operationId: z.string(),
  code: z.string(),
  name: z.string(),
  type: z.enum(OperationType),
  remainingJobCount: z.coerce.number(),
  notDoneJobCount: z.coerce.number(),
  overdueJobCount: z.coerce.number(),
  waitingPartCount: z.coerce.number(),
  isBusiest: z.boolean(),
});

export type ProductionExecutionOperationRes = z.infer<
  typeof productionExecutionOperationResSchema
>;
