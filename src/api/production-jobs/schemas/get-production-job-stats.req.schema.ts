import { z } from 'zod';

import { getProductionJobsReqSchema } from './get-production-jobs.req.schema.js';

export const getProductionJobStatsReqSchema = getProductionJobsReqSchema.pick({
  q: true,
  orderId: true,
  itemId: true,
  partnerId: true,
  startDate: true,
  endDate: true,
});

export type GetProductionJobStatsReq = z.infer<
  typeof getProductionJobStatsReqSchema
>;
