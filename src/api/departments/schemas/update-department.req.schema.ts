import { z } from 'zod';

export const updateDepartmentReqSchema = z.object({
  code: z.string().trim().min(1).max(50).optional().describe('Department code'),
  name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .optional()
    .describe('Department name'),
  description: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .describe('Department description'),
  isActive: z.boolean().optional().describe('Active status'),
});

export type UpdateDepartmentReq = z.infer<typeof updateDepartmentReqSchema>;
