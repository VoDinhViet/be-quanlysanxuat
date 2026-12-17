import { z } from 'zod';

import { SummaryMetric } from '../../../common/summary/summary.dto.js';
import { OrderStatus } from '../../../database/schemas/index.js';
import { OrderValueGroupBy } from '../orders-summary.constant.js';
import { orderTotalRangeReqSchema } from './order-total-range.req.schema.js';

export const getOrderValueSummaryReqSchema = orderTotalRangeReqSchema.extend({
  groupBy: z
    .enum(OrderValueGroupBy)
    .optional()
    .describe(
      'Nhóm theo tháng, khách hàng, trạng thái hoặc nhân viên phụ trách; mặc định month. minTotal, maxTotal chỉ áp khi groupBy=partner; limit chỉ áp khi groupBy=partner hoặc salesperson',
    ),
  metric: z
    .enum(SummaryMetric)
    .optional()
    .describe(
      'Tiêu chí xếp hạng các nhóm partner, status, salesperson: total (giá trị) hoặc count (số đơn); mặc định total',
    ),
  status: z.enum(OrderStatus).optional().describe('Chỉ đơn ở trạng thái này'),
  excludeRejected: z
    .stringbool()
    .optional()
    .describe(
      'Bỏ đơn REJECTED; mặc định true, trừ khi groupBy=status hoặc đã lọc theo status',
    ),
});

export type GetOrderValueSummaryReq = z.infer<
  typeof getOrderValueSummaryReqSchema
>;
