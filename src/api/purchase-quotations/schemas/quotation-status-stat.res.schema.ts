import { z } from 'zod';

export const quotationStatusStatResSchema = z.object({
  status: z.string(),
  quotationCount: z.coerce.number(),
});

export type QuotationStatusStatRes = z.infer<
  typeof quotationStatusStatResSchema
>;
