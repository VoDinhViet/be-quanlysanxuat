import { z } from 'zod';

import { ProductionExecutionOperationSort } from '../production-execution.constant.js';

export const getProductionExecutionOperationsReqSchema = z.object({
  q: z.string().trim().min(1).optional(),
  partnerId: z.uuid().optional().describe('Lọc theo khách hàng'),
  startDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: order.dueDate >= startDate'),
  endDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: order.dueDate <= endDate'),
  sort: z
    .enum(ProductionExecutionOperationSort)
    .optional()
    .describe('Sắp xếp công đoạn'),
});

export type GetProductionExecutionOperationsReq = z.infer<
  typeof getProductionExecutionOperationsReqSchema
>;
