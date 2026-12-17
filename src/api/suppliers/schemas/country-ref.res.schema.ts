import { z } from 'zod';

export const countryRefResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  logoUrl: z.string().nullable(),
});

export type CountryRefRes = z.infer<typeof countryRefResSchema>;
