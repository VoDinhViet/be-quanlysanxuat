import { z } from 'zod';

import { productionJobBaseResSchema } from './production-job.res.schema.js';

export const productionJobRefResSchema = productionJobBaseResSchema.pick({
  id: true,
  code: true,
});

export type ProductionJobRefRes = z.infer<typeof productionJobRefResSchema>;
