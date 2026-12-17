import { z } from 'zod';

import { productionProgressStatusResSchema } from './production-progress-status.res.schema.js';

export const productionProgressResSchema = z.object({
  total: z.coerce.number(),
  breakdown: z.array(productionProgressStatusResSchema),
});

export type ProductionProgressRes = z.infer<typeof productionProgressResSchema>;
