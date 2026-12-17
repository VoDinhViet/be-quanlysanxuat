import { z } from 'zod';

export const uploadTicketResSchema = z.object({
  ticket: z.string(),
  expiresAt: z.coerce.date(),
});

export type UploadTicketRes = z.infer<typeof uploadTicketResSchema>;
