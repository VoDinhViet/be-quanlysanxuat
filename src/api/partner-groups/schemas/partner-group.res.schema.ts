import { z } from 'zod';

export const partnerGroupResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
});

export type PartnerGroupRes = z.infer<typeof partnerGroupResSchema>;
