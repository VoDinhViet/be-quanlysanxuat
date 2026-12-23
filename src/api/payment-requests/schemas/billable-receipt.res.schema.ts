import { z } from 'zod';

import { Currency } from '../../../database/schemas/index.js';

export const billableReceiptResSchema = z.object({
  id: z.string(),
  code: z.string(),
  postedAt: z.coerce.date(),
  supplier: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  purchaseOrders: z.array(z.object({ id: z.string(), code: z.string() })),
  lineCount: z.number(),
  amounts: z.array(
    z.object({ currency: z.enum(Currency), amount: z.number() }),
  ),
});

export type BillableReceiptRes = z.infer<typeof billableReceiptResSchema>;
