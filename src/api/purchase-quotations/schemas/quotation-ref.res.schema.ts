import { z } from 'zod';

import { quotationResSchema } from './quotation.res.schema.js';

export const quotationRefResSchema = quotationResSchema.pick({
  id: true,
  code: true,
});

export type QuotationRefRes = z.infer<typeof quotationRefResSchema>;
