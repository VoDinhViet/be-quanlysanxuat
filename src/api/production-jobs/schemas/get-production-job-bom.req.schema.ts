import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';

export const getProductionJobBomReqSchema = pageOptionsSchema;

export type GetProductionJobBomReq = z.infer<
  typeof getProductionJobBomReqSchema
>;
