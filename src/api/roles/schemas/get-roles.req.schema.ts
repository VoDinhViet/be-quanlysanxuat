import { z } from 'zod';

export const getRolesReqSchema = z.object({
  q: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Search on code or name (accent-insensitive)'),
});

export type GetRolesReq = z.infer<typeof getRolesReqSchema>;
