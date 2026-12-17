import { z } from 'zod';

import { OperationType } from '../../../database/schemas/index.js';
import { operationRefResSchema } from '../../operations/schemas/operation-ref.res.schema.js';

export const routingOperationResSchema = z.object({
  id: z.string(),
  type: z.enum(OperationType),
  sortOrder: z.coerce.number(),
  note: z.string().nullable(),
  operation: operationRefResSchema,
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type RoutingOperationRes = z.infer<typeof routingOperationResSchema>;
