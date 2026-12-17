import { z } from 'zod';

export const iqcStatsResSchema = z.object({
  total: z.coerce.number(),
  notInspected: z.coerce.number(),
  pass: z.coerce.number(),
  fail: z.coerce.number(),
  pending: z.coerce.number(),
  waitingReturn: z.coerce.number(),
  completed: z.coerce.number(),
  cancelled: z.coerce.number(),
});

export type IqcStatsRes = z.infer<typeof iqcStatsResSchema>;
