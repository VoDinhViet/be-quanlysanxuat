import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import { PartnerStatus } from '../../../database/schemas/index.js';

export const getBusinessPartnersReqSchema = pageOptionsSchema.extend({
  status: z.enum(PartnerStatus).optional(),
  partnerGroupId: z
    .uuid()
    .optional()
    .describe('Filter by business partner group id'),
});

export type GetBusinessPartnersReq = z.infer<
  typeof getBusinessPartnersReqSchema
>;
