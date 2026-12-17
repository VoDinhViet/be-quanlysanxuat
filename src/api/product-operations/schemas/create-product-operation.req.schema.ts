import { z } from 'zod';

export const createProductOperationReqSchema = z.object({
  operationId: z.uuid().describe('Master operation (công đoạn) id'),
  sortOrder: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe('Thứ tự công đoạn, mặc định 0'),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
});

export type CreateProductOperationReq = z.infer<
  typeof createProductOperationReqSchema
>;
