import { z } from 'zod';

import { Currency } from '../../../database/schemas/index.js';

export const vatByRateResSchema = z.object({
  vatPercent: z.coerce.number(),
  vatAmount: z.coerce.number(),
});

export type VatByRateRes = z.infer<typeof vatByRateResSchema>;

export const purchaseOrderAmountsResSchema = z.object({
  currency: z.enum(Currency),
  exchangeRate: z.coerce.number(),
  subtotal: z.coerce.number(),
  vatAmount: z.coerce.number(),
  vatByRate: z.array(vatByRateResSchema),
  otherCost: z.coerce.number(),
  otherCostNote: z.string().nullable(),
  advancePaymentAmount: z.coerce.number(),
  advancePaymentNote: z.string().nullable(),
});

export type PurchaseOrderAmountsRes = z.infer<
  typeof purchaseOrderAmountsResSchema
>;
