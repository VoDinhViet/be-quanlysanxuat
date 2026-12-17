import { z } from 'zod';

export const createCredentialReqSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(1)
    .max(100)
    .describe('Login username'),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email())
    .describe('Login email'),
  // Mật khẩu giữ nguyên khoảng trắng, không trim.
  password: z.string().min(6).describe('Password'),
  roleId: z.uuid().optional().describe('Role id to assign to this credential'),
  credentialEnabled: z
    .boolean()
    .nullable()
    .optional()
    .describe('Enable credential for login'),
});

export type CreateCredentialReq = z.infer<typeof createCredentialReqSchema>;
