import { z } from 'zod';

export const getProductionExecutionJobReqSchema = z.object({
  operationId: z
    .uuid()
    .describe(
      'Công đoạn đang làm việc (operations.id) — bắt buộc, phải nằm trong phạm vi được phân công',
    ),
});

export type GetProductionExecutionJobReq = z.infer<
  typeof getProductionExecutionJobReqSchema
>;
