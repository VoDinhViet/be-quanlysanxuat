import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';

export const getOperationAssignmentsReqSchema = pageOptionsSchema.extend({
  departmentId: z.uuid().optional().describe('Lọc theo phòng ban'),
  positionId: z.uuid().optional().describe('Lọc theo chức vụ'),
});

export type GetOperationAssignmentsReq = z.infer<
  typeof getOperationAssignmentsReqSchema
>;
