import { z } from 'zod';

export const supplierGroupResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
});

export type SupplierGroupRes = z.infer<typeof supplierGroupResSchema>;
