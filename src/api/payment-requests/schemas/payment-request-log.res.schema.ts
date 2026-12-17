import { z } from 'zod';

import { PaymentRequestLogAction } from '../../../database/schemas/index.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';

export const paymentRequestLogResSchema = z.object({
  id: z.string(),
  action: z.enum(PaymentRequestLogAction),
  content: z.string(),
  performerBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
});

export type PaymentRequestLogRes = z.infer<typeof paymentRequestLogResSchema>;
