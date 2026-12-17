import { z } from 'zod';

import { ProductionJobStatus } from '../../../database/schemas/index.js';

export const jobDueDateResSchema = z.object({
  id: z.string(),
  code: z.string(),
  orderCode: z.string(),
  dueDate: z.coerce.date(),
  status: z.enum(ProductionJobStatus),
});

export type JobDueDateRes = z.infer<typeof jobDueDateResSchema>;
