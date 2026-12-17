import { z } from 'zod';

import { ProductionOrderNcrAction } from '../../../database/schemas/index.js';

export const createNcrProductionOrderReqSchema = z.object({
  action: z
    .enum(ProductionOrderNcrAction)
    .describe('REWORK = LSX sửa chữa, REMAKE = LSX làm mới'),
});

export type CreateNcrProductionOrderReq = z.infer<
  typeof createNcrProductionOrderReqSchema
>;
