import { z } from 'zod';

export const ncrSummaryResSchema = z.object({
  count: z.coerce.number(),
  totalNgQty: z.coerce.number(),
});

export type NcrSummaryRes = z.infer<typeof ncrSummaryResSchema>;
