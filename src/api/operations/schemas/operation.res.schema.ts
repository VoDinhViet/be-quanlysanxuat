import { z } from 'zod';

import {
  OperationStatus,
  OperationType,
} from '../../../database/schemas/index.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';

export const operationResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  type: z.enum(OperationType),
  note: z.string().nullable(),
  status: z.enum(OperationStatus),
  creatorBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type OperationRes = z.infer<typeof operationResSchema>;
