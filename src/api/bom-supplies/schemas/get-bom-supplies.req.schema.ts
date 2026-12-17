import type { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';

export const getBomSuppliesReqSchema = pageOptionsSchema;

export type GetBomSuppliesReq = z.infer<typeof getBomSuppliesReqSchema>;
