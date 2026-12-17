import { z } from 'zod';

export const businessPartnerOptionResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
});

export type BusinessPartnerOptionRes = z.infer<
  typeof businessPartnerOptionResSchema
>;
