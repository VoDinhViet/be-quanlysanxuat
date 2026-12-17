import { z } from 'zod';

import { OrderStatus } from '../../../database/schemas/index.js';
import { orderTotalRangeReqSchema } from './order-total-range.req.schema.js';

export const getOrderTopValueReqSchema = orderTotalRangeReqSchema.extend({
  status: z.enum(OrderStatus).optional().describe('Chỉ đơn ở trạng thái này'),
  excludeRejected: z
    .stringbool()
    .optional()
    .describe('Bỏ đơn REJECTED; mặc định true, trừ khi đã lọc theo status'),
});

export type GetOrderTopValueReq = z.infer<typeof getOrderTopValueReqSchema>;
