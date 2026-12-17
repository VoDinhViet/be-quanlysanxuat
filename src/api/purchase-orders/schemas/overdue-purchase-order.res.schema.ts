import { z } from 'zod';

export const overduePurchaseOrderResSchema = z.object({
  id: z.string(),
  code: z.string(),
  supplierName: z.string(),
  expectedDate: z.string(),
  daysOverdue: z.coerce.number(),
  orderedQuantity: z.coerce.number(),
  receivedQuantity: z.coerce.number(),
});

export type OverduePurchaseOrderRes = z.infer<
  typeof overduePurchaseOrderResSchema
>;
