import { z } from 'zod';

export const updateProductionJobIssueReqSchema = z.object({
  requiredQty: z.number().positive().describe('Số lượng cần cho Job'),
});

export type UpdateProductionJobIssueReq = z.infer<
  typeof updateProductionJobIssueReqSchema
>;
