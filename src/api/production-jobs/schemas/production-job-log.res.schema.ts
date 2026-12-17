import { z } from 'zod';

import { ProductionJobLogAction } from '../../../database/schemas/index.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';

export const productionJobLogResSchema = z.object({
  id: z.string(),
  action: z.enum(ProductionJobLogAction),
  content: z.string(),
  performerBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
});

export type ProductionJobLogRes = z.infer<typeof productionJobLogResSchema>;
