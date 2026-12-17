import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import { OrderStatus } from '../../../database/schemas/index.js';

export const getOrdersReqSchema = pageOptionsSchema.extend({
  partnerId: z.uuid().optional().describe('Filter by business partner id'),
  assignedUserId: z
    .uuid()
    .optional()
    .describe('Filter by sales staff (users) id'),
  status: z.enum(OrderStatus).optional(),
  startDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: dueDate >= startDate'),
  endDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: dueDate <= endDate'),
});

export type GetOrdersReq = z.infer<typeof getOrdersReqSchema>;
