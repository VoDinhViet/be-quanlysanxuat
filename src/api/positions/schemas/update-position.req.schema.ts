import { z } from 'zod';

export const updatePositionReqSchema = z.object({
  departmentId: z
    .uuid()
    .optional()
    .describe('Department this position belongs to'),
  code: z.string().trim().min(1).max(50).optional().describe('Position code'),
  name: z.string().trim().min(1).max(255).optional().describe('Position name'),
  description: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .describe('Position description'),
});

export type UpdatePositionReq = z.infer<typeof updatePositionReqSchema>;
