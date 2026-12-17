import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import { ProductionOrderStatus } from '../../../database/schemas/index.js';

export const getProductionOrdersReqSchema = pageOptionsSchema.extend({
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

export type GetProductionOrdersReq = z.infer<
  typeof getProductionOrdersReqSchema
>;
