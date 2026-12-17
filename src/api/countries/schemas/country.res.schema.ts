import { z } from 'zod';

export const countryResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  logoUrl: z.string().nullable(),
});

export type CountryRes = z.infer<typeof countryResSchema>;
