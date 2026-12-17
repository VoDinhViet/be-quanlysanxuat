import { z } from 'zod';

export const createRoleReqSchema = z.object({
  code: z.string().trim().min(1).max(50).describe('Stable role code, e.g. QC'),
  name: z.string().trim().min(1).max(255).describe('Display name'),
  description: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .nullable()
    .optional()
    .describe('Description'),
  permissions: z
    .array(z.string().trim().min(1))
    .describe(
      'Permission codes granted to this role — validated against PERMISSION_CODES',
    ),
});

export type CreateRoleReq = z.infer<typeof createRoleReqSchema>;
