import { z } from 'zod';

export const getUserOptionsReqSchema = z.object({
  q: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Search on code or full name (accent-insensitive)'),
});

export type GetUserOptionsReq = z.infer<typeof getUserOptionsReqSchema>;
