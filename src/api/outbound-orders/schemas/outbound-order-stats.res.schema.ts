import { z } from 'zod';

export const outboundOrderStatsResSchema = z.object({
  total: z.coerce.number(),
  notInvoiced: z.coerce.number(),
});

export type OutboundOrderStatsRes = z.infer<typeof outboundOrderStatsResSchema>;
