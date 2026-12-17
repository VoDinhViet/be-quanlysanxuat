import { z } from 'zod';

export const loginResSchema = z.object({
  userId: z.string(),
  accessToken: z.string(),
  refreshToken: z.string(),
  tokenType: z.string(),
});

export type LoginRes = z.infer<typeof loginResSchema>;
