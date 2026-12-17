import type { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';

export const getBomOperationsReqSchema = pageOptionsSchema;

export type GetBomOperationsReq = z.infer<typeof getBomOperationsReqSchema>;
