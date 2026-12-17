import { z } from 'zod';

import { OperationType } from '../../../database/schemas/index.js';

export const operationRefResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  type: z.enum(OperationType),
});

export type OperationRefRes = z.infer<typeof operationRefResSchema>;
