import { z } from 'zod';

export const getBusinessPartnerOptionsReqSchema = z.object({
  q: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Search on code or name (accent-insensitive)'),
});

export type GetBusinessPartnerOptionsReq = z.infer<
  typeof getBusinessPartnerOptionsReqSchema
>;
