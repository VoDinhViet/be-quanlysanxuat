import { z } from 'zod';

export const supplierStatsResSchema = z.object({
  total: z.coerce.number(),
  active: z.coerce.number(),
  paused: z.coerce.number(),
  stopped: z.coerce.number(),
});

export type SupplierStatsRes = z.infer<typeof supplierStatsResSchema>;
