import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';

export const getDepartmentsReqSchema = pageOptionsSchema.extend({
  isActive: z.stringbool().optional().describe('Filter by active status'),
});

export type GetDepartmentsReq = z.infer<typeof getDepartmentsReqSchema>;
