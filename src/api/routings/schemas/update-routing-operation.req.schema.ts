import { z } from 'zod';

import { OperationType } from '../../../database/schemas/index.js';

export const updateRoutingOperationReqSchema = z.object({
  type: z.enum(OperationType).optional(),
  sortOrder: z.number().int().min(0).optional(),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
});

export type UpdateRoutingOperationReq = z.infer<
  typeof updateRoutingOperationReqSchema
>;
