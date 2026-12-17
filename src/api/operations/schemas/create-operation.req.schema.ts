import { z } from 'zod';

import {
  OperationStatus,
  OperationType,
} from '../../../database/schemas/index.js';

export const createOperationReqSchema = z.object({
  code: z.string().trim().min(1).max(50).describe('Operation code'),
  name: z.string().trim().min(1).max(255).describe('Operation name'),
  type: z
    .enum(OperationType)
    .optional()
    .describe('Defaults to INHOUSE when omitted'),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
  status: z
    .enum(OperationStatus)
    .optional()
    .describe('Defaults to ACTIVE when omitted'),
});

export type CreateOperationReq = z.infer<typeof createOperationReqSchema>;
