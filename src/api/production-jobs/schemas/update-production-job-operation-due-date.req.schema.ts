import { z } from 'zod';

export const updateProductionJobOperationDueDateReqSchema = z.object({
  dueDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .describe('Hạn cần hoàn thành công đoạn'),
});

export type UpdateProductionJobOperationDueDateReq = z.infer<
  typeof updateProductionJobOperationDueDateReqSchema
>;
