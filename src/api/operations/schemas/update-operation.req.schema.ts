import { z } from 'zod';

import {
  OperationStatus,
  OperationType,
} from '../../../database/schemas/index.js';

export const updateOperationReqSchema = z.object({
  code: z.string().trim().min(1).max(50).optional().describe('Operation code'),
  name: z.string().trim().min(1).max(255).optional().describe('Operation name'),
  type: z.enum(OperationType).optional(),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
  status: z.enum(OperationStatus).optional(),
});

export type UpdateOperationReq = z.infer<typeof updateOperationReqSchema>;
