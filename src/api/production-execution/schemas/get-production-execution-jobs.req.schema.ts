import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import { JobOperationProgress } from '../production-execution.constant.js';

export const getProductionExecutionJobsReqSchema = pageOptionsSchema.extend({
  operationId: z
    .uuid()
    .optional()
    .describe(
      'Công đoạn đang chọn (operations.id). Bỏ trống = "Tất cả công đoạn" người dùng được phép: mỗi dòng là một cặp Job × công đoạn',
    ),
  operationStatus: z
    .enum(JobOperationProgress)
    .optional()
    .describe('Lọc theo trạng thái công đoạn (cột operationStatus của dòng)'),
  ready: z
    .stringbool()
    .optional()
    .describe(
      'true = chỉ Job có ít nhất một node sẵn sàng làm ở công đoạn của dòng (cột waitingPartCount > 0)',
    ),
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
});

export type GetProductionExecutionJobsReq = z.infer<
  typeof getProductionExecutionJobsReqSchema
>;
