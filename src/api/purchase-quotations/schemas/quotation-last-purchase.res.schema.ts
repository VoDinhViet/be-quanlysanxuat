import { z } from 'zod';

import { Currency } from '../../../database/schemas/index.js';
import { supplierRefResSchema } from '../../suppliers/schemas/supplier-ref.res.schema.js';

export const quotationLastPurchaseResSchema = z.object({
  itemId: z.string(),
  supplier: supplierRefResSchema,
  unitPrice: z.coerce.number(),
  currency: z.enum(Currency),
  orderDate: z.coerce.date(),
});

export type QuotationLastPurchaseRes = z.infer<
  typeof quotationLastPurchaseResSchema
>;
