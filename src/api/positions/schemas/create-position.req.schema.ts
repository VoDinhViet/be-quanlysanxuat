import { z } from 'zod';

export const createPositionReqSchema = z.object({
  departmentId: z.uuid().describe('Department this position belongs to'),
  code: z.string().trim().min(1).max(50).describe('Position code'),
  name: z.string().trim().min(1).max(255).describe('Position name'),
  description: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .describe('Position description'),
});

export type CreatePositionReq = z.infer<typeof createPositionReqSchema>;
