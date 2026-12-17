import { z } from 'zod';

export const createRoutingOperationReqSchema = z.object({
  operationId: z.uuid().describe('Master operation (công đoạn) id'),
  sortOrder: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe('STT chạy — sibling order; defaults to 0'),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
});

export type CreateRoutingOperationReq = z.infer<
  typeof createRoutingOperationReqSchema
>;
