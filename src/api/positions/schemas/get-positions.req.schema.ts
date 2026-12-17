import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';

export const getPositionsReqSchema = pageOptionsSchema.extend({
  departmentId: z.uuid().optional().describe('Filter by department id'),
});

export type GetPositionsReq = z.infer<typeof getPositionsReqSchema>;
