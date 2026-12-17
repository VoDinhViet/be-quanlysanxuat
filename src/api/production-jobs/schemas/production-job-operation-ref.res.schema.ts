import type { z } from 'zod';

import { productionJobOperationResSchema } from './production-job-operation.res.schema.js';

export const productionJobOperationRefResSchema =
  productionJobOperationResSchema.pick({ code: true, name: true });

export type ProductionJobOperationRefRes = z.infer<
  typeof productionJobOperationRefResSchema
>;
