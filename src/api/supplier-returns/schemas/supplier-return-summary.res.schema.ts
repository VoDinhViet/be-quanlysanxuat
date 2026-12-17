import { z } from 'zod';

export const supplierReturnSummaryResSchema = z.object({
  status: z.string().optional(),
  supplierId: z.string().optional(),
  supplierName: z.string().optional(),
  returnCount: z.coerce.number(),
  totalQuantity: z.coerce.number(),
});

export type SupplierReturnSummaryRes = z.infer<
  typeof supplierReturnSummaryResSchema
>;
