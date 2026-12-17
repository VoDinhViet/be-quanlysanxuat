import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import { OutsourcingOrderStatus } from '../../../database/schemas/index.js';

export const getOutsourcingOrdersReqSchema = pageOptionsSchema.extend({
  status: z.enum(OutsourcingOrderStatus).optional(),
});

export type GetOutsourcingOrdersReq = z.infer<
  typeof getOutsourcingOrdersReqSchema
>;
