import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';

export const getItemIssuesReqSchema = pageOptionsSchema;

export type GetItemIssuesReq = z.infer<typeof getItemIssuesReqSchema>;
