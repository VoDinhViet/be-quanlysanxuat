import type { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';

export const getProductionOrderLogsReqSchema = pageOptionsSchema;

export type GetProductionOrderLogsReq = z.infer<
  typeof getProductionOrderLogsReqSchema
>;
