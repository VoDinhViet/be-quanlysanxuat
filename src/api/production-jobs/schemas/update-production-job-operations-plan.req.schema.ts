import { z } from 'zod';

const updateProductionJobOperationPlanItemReqSchema = z.object({
  id: z.uuid().optional().describe('ID công đoạn cụ thể trong Job'),
  operationIds: z
    .array(z.uuid())
    .optional()
    .describe('Danh sách ID công đoạn cụ thể trong Job'),
  dueDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .describe('Hạn cần hoàn thành công đoạn'),
});

export const updateProductionJobOperationsPlanReqSchema = z.object({
  operations: z
    .array(updateProductionJobOperationPlanItemReqSchema)
    .describe('Danh sách hạn hoàn thành các công đoạn trong Job'),
});

export type UpdateProductionJobOperationsPlanReq = z.infer<
  typeof updateProductionJobOperationsPlanReqSchema
>;
