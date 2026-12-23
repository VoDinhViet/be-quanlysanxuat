import { z } from 'zod';

import { businessPartnerRefResSchema } from '../../business-partners/schemas/business-partner-ref.res.schema.js';

export const productUsingItemResSchema = z.object({
  bomLineId: z.string(),
  productId: z.string(),
  code: z.string(),
  revision: z.string(),
  name: z.string(),
  partner: businessPartnerRefResSchema.nullable(),
  quantity: z.coerce.number(),
});

export type ProductUsingItemRes = z.infer<typeof productUsingItemResSchema>;
