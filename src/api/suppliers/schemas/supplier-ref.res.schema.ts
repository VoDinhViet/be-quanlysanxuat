import { z } from 'zod';

export const supplierRefResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
});

export type SupplierRefRes = z.infer<typeof supplierRefResSchema>;
