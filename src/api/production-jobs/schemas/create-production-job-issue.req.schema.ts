import { z } from 'zod';

export const createProductionJobIssueReqSchema = z.object({
  itemId: z.uuid().describe('Vật tư (SUPPLY) thêm vào Job'),
  requiredQty: z.number().positive().describe('Số lượng cần cho Job'),
});
