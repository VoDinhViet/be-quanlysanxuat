import { z } from 'zod';

export const loginReqSchema = z.object({
  identifier: z
    .string()
    .trim()
    .toLowerCase()
    .min(1)
    .describe('Username hoặc email'),
  // Mật khẩu giữ nguyên khoảng trắng, không trim.
  password: z.string().min(6).describe('Password'),
});

export type LoginReq = z.infer<typeof loginReqSchema>;
