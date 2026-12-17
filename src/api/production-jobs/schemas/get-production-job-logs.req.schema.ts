import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';

export const getProductionJobLogsReqSchema = pageOptionsSchema;

export type GetProductionJobLogsReq = z.infer<
  typeof getProductionJobLogsReqSchema
>;
