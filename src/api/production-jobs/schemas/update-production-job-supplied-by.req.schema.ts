import { z } from 'zod';

import { SuppliedByParty } from '../../../database/schemas/index.js';

export const updateProductionJobSuppliedByReqSchema = z.object({
  suppliedBy: z
    .enum(SuppliedByParty)
    .describe('Nguồn cấp vật tư: hàng công ty (mua) hoặc khách cấp'),
});

export type UpdateProductionJobSuppliedByReq = z.infer<
  typeof updateProductionJobSuppliedByReqSchema
>;
