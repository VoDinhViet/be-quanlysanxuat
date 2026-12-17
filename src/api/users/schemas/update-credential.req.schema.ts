import { z } from 'zod';

// Trường `credential` của PATCH /users/:userId. `username` và `email` bắt buộc khi gửi `credential`
// (giống `createCredentialReqSchema`); chưa có credential mà không gửi `password` thì service trả E207.
export const updateCredentialReqSchema = z.object({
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
  password: z
    .string()
    .min(6)
    .optional()
    .describe('New password — omit to keep the current one'),
  roleId: z.uuid().optional().describe('Role id to assign to this credential'),
  credentialEnabled: z
    .boolean()
    .nullable()
    .optional()
    .describe('Enable credential for login'),
});

export type UpdateCredentialReq = z.infer<typeof updateCredentialReqSchema>;
