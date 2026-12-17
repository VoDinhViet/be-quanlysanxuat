import { z } from 'zod';

export const getCountriesReqSchema = z.object({
  q: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Search on code or name (accent-insensitive)'),
});

export type GetCountriesReq = z.infer<typeof getCountriesReqSchema>;
