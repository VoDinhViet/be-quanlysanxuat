import { z } from 'zod';

export const supplierGroupRefResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
});

export type SupplierGroupRefRes = z.infer<typeof supplierGroupRefResSchema>;
