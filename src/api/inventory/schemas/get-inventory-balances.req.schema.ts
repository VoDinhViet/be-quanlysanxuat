import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import { ItemType } from '../../../database/schemas/index.js';

export const getInventoryBalancesReqSchema = pageOptionsSchema.extend({
  itemType: z
    .enum(ItemType)
    .optional()
    .describe('Bỏ trống = mọi loại (FG/SUPPLY)'),
});

export type GetInventoryBalancesReq = z.infer<
  typeof getInventoryBalancesReqSchema
>;
