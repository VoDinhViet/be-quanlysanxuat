import type { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';

export const getProductOperationsReqSchema = pageOptionsSchema;

export type GetProductOperationsReq = z.infer<
  typeof getProductOperationsReqSchema
>;
