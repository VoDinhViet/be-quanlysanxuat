import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';

export const getJobOperationReportsReqSchema = pageOptionsSchema.extend({
  operationId: z
    .uuid()
    .optional()
    .describe('Lọc theo ID danh mục công đoạn (operationId)'),
  jobOperationId: z
    .uuid()
    .optional()
    .describe('Lọc theo ID công đoạn của Job (jobOperationId)'),
  bomItemId: z.uuid().optional().describe('Lọc theo node của Job (bomItemId)'),
});

export type GetJobOperationReportsReq = z.infer<
  typeof getJobOperationReportsReqSchema
>;
