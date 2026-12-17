import { z } from 'zod';

export const iqcSupplierFailRateResSchema = z.object({
  supplierId: z.string(),
  supplierName: z.string(),
  inspectionCount: z.coerce.number(),
  failCount: z.coerce.number(),
  failRate: z.coerce.number(),
});

export type IqcSupplierFailRateRes = z.infer<
  typeof iqcSupplierFailRateResSchema
>;
