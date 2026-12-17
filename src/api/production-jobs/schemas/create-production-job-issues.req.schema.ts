import { z } from 'zod';

import { createProductionJobIssueReqSchema } from './create-production-job-issue.req.schema.js';

export const createProductionJobIssuesReqSchema = z.object({
  items: z
    .array(createProductionJobIssueReqSchema)
    .min(1)
    .describe('Vật tư thêm vào Job — tối thiểu 1 dòng, không trùng itemId'),
});

export type CreateProductionJobIssuesReq = z.infer<
  typeof createProductionJobIssuesReqSchema
>;
