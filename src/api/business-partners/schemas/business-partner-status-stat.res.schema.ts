import { z } from 'zod';

export const businessPartnerStatusStatResSchema = z.object({
  status: z.string(),
  partnerCount: z.coerce.number(),
});

export type BusinessPartnerStatusStatRes = z.infer<
  typeof businessPartnerStatusStatResSchema
>;
