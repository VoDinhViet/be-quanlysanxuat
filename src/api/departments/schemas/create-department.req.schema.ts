import { z } from 'zod';

export const createDepartmentReqSchema = z.object({
  code: z.string().trim().min(1).max(50).describe('Department code'),
  name: z.string().trim().min(1).max(255).describe('Department name'),
  description: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .describe('Department description'),
  isActive: z.boolean().optional().describe('Active status'),
});

export type CreateDepartmentReq = z.infer<typeof createDepartmentReqSchema>;
