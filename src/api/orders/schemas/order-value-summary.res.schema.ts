import { z } from 'zod';

export const orderValueSummaryResSchema = z.object({
  month: z.string().optional(),
  status: z.string().optional(),
  partnerName: z.string().optional(),
  salespersonName: z.string().optional(),
  totalValue: z.coerce.number(),
  orderCount: z.coerce.number(),
});

export type OrderValueSummaryRes = z.infer<typeof orderValueSummaryResSchema>;
