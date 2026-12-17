import { z } from 'zod';

import { ProductionJobStatus } from '../../../database/schemas/index.js';

export const productionProgressStatusResSchema = z.object({
  status: z.enum(ProductionJobStatus),
  count: z.coerce.number(),
  percent: z.coerce.number(),
});

export type ProductionProgressStatusRes = z.infer<
  typeof productionProgressStatusResSchema
>;
