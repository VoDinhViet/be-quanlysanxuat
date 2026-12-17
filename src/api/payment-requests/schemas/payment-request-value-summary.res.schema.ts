import { z } from 'zod';

export const paymentRequestValueSummaryResSchema = z.object({
  status: z.string(),
  requestCount: z.coerce.number(),
  totalValue: z.coerce.number(),
});

export type PaymentRequestValueSummaryRes = z.infer<
  typeof paymentRequestValueSummaryResSchema
>;
