import type { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';

export const getPartnerGroupsReqSchema = pageOptionsSchema;

export type GetPartnerGroupsReq = z.infer<typeof getPartnerGroupsReqSchema>;
