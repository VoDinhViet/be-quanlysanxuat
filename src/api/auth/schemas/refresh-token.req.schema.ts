import { z } from 'zod';

export const refreshTokenReqSchema = z.object({
  refreshToken: z.string().trim().min(1).describe('Refresh token'),
});

export type RefreshTokenReq = z.infer<typeof refreshTokenReqSchema>;
