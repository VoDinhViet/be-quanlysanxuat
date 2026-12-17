import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';

/** Phân trang + tìm kiếm (`q` theo mã hoặc họ tên) và lọc theo phòng ban / chức vụ nhân sự được
 * phân công vào một công đoạn. */
export const getOperationAssignmentsReqSchema = pageOptionsSchema.extend({
  departmentId: z.uuid().optional().describe('Lọc theo phòng ban'),
  positionId: z.uuid().optional().describe('Lọc theo chức vụ'),
});

export type GetOperationAssignmentsReq = z.infer<
  typeof getOperationAssignmentsReqSchema
>;
