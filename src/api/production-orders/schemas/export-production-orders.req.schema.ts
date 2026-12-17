import { z } from 'zod';

import { ProductionOrderStatus } from '../../../database/schemas/index.js';

// Ngày lọc khai `z.string().pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))` vì `z.coerce.date()` đứng một mình không dựng
// được JSON Schema cho Swagger.
export const exportProductionOrdersReqSchema = z.object({
  q: z.string().trim().min(1).optional(),
  status: z
    .enum(ProductionOrderStatus)
    .optional()
    .describe('PENDING (Chờ duyệt) | APPROVED (Đã duyệt)'),
  partnerId: z.uuid().optional().describe('Filter by business partner id'),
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
});

export type ExportProductionOrdersReq = z.infer<
  typeof exportProductionOrdersReqSchema
>;
