import { z } from 'zod';

export const partnerPersonResSchema = z.object({
  id: z.string(),
  name: z.string(),
  position: z.string().nullable(),
  phoneNumber: z.string().nullable(),
  email: z.string().nullable(),
  note: z.string().nullable(),
  isPrimary: z.boolean(),
});

export type PartnerPersonRes = z.infer<typeof partnerPersonResSchema>;
