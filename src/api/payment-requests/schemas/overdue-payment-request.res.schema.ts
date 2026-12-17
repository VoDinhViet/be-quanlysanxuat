import { z } from 'zod';

import { Currency } from '../../../database/schemas/index.js';

export const overduePaymentRequestResSchema = z.object({
  id: z.string(),
  code: z.string(),
  supplierName: z.string(),
  dueDate: z.string(),
  daysOverdue: z.coerce.number(),
  requestedAmount: z.coerce.number(),
  currency: z.enum(Currency),
});

export type OverduePaymentRequestRes = z.infer<
  typeof overduePaymentRequestResSchema
>;
