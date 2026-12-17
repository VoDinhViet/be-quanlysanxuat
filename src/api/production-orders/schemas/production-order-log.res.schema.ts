import { z } from 'zod';

import { ProductionOrderLogAction } from '../../../database/schemas/index.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';

export const productionOrderLogResSchema = z.object({
  id: z.string(),
  action: z.enum(ProductionOrderLogAction),
  content: z.string(),
  performerBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
});

export type ProductionOrderLogRes = z.infer<typeof productionOrderLogResSchema>;
