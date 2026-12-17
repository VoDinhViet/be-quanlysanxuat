import { z } from 'zod';

export const purchaseOrderSupplierValueResSchema = z.object({
  supplierId: z.string(),
  supplierName: z.string(),
  totalValue: z.coerce.number(),
  orderCount: z.coerce.number(),
});

export type PurchaseOrderSupplierValueRes = z.infer<
  typeof purchaseOrderSupplierValueResSchema
>;
