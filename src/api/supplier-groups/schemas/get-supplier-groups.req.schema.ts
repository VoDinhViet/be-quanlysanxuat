import type { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';

export const getSupplierGroupsReqSchema = pageOptionsSchema;

export type GetSupplierGroupsReq = z.infer<typeof getSupplierGroupsReqSchema>;
