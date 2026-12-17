import { z } from 'zod';

import { OperationType } from '../../../database/schemas/index.js';

export const getProductionJobOperationTypeStatsReqSchema = z.object({
  type: z
    .enum(OperationType)
    .optional()
    .describe(
      'Chỉ loại công đoạn này, OUTSOURCE là gia công ngoài; bỏ trống thì gộp theo loại',
    ),
});

export type GetProductionJobOperationTypeStatsReq = z.infer<
  typeof getProductionJobOperationTypeStatsReqSchema
>;
