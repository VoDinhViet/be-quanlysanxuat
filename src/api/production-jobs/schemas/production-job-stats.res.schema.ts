import { z } from 'zod';

export const productionJobStatsResSchema = z.object({
  total: z.coerce.number(),
  pending: z.coerce.number(),
  inProgress: z.coerce.number(),
  suspended: z.coerce.number(),
  waitingQc: z.coerce.number(),
  waitingDelivery: z.coerce.number(),
  completed: z.coerce.number(),
});

export type ProductionJobStatsRes = z.infer<typeof productionJobStatsResSchema>;
