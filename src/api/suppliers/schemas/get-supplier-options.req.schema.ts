import { z } from 'zod';

export const getSupplierOptionsReqSchema = z.object({
  q: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Search on code or name (accent-insensitive)'),
});

export type GetSupplierOptionsReq = z.infer<typeof getSupplierOptionsReqSchema>;
