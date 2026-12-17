import { z } from 'zod';

export const updateSupplierReturnReqSchema = z.object({
  returnReason: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .nullable()
    .optional()
    .describe('Lý do trả hàng'),
});

export type UpdateSupplierReturnReq = z.infer<
  typeof updateSupplierReturnReqSchema
>;
