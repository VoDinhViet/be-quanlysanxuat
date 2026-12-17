import { z } from 'zod';

export const partnerGroupRefResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
});

export type PartnerGroupRefRes = z.infer<typeof partnerGroupRefResSchema>;
