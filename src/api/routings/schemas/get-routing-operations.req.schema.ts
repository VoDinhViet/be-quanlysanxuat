import type { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';

export const getRoutingOperationsReqSchema = pageOptionsSchema;

export type GetRoutingOperationsReq = z.infer<
  typeof getRoutingOperationsReqSchema
>;
