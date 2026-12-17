import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import { UserStatus } from '../../../database/schemas/index.js';

export const getUsersReqSchema = pageOptionsSchema.extend({
  status: z.enum(UserStatus).optional().describe('Filter by user status'),
  departmentId: z.uuid().optional().describe('Filter by department id'),
  positionId: z.uuid().optional().describe('Filter by position id'),
  excludeOperationId: z
    .uuid()
    .optional()
    .describe(
      'Bỏ qua nhân sự đã được phân công vào công đoạn này (dùng cho hộp thoại phân công — chỉ liệt kê người chưa thuộc công đoạn)',
    ),
});

export type GetUsersReq = z.infer<typeof getUsersReqSchema>;
