import { z } from 'zod';

import { Currency } from '../../../database/schemas/index.js';

export const quotationItemSupplierLastPurchaseResSchema = z.object({
  unitPrice: z.coerce.number(),
  currency: z.enum(Currency),
  orderDate: z.coerce.date(),
});

export type QuotationItemSupplierLastPurchaseRes = z.infer<
  typeof quotationItemSupplierLastPurchaseResSchema
>;
