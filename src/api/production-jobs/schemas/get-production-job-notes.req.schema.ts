import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';

export const getProductionJobNotesReqSchema = pageOptionsSchema;

export type GetProductionJobNotesReq = z.infer<
  typeof getProductionJobNotesReqSchema
>;
