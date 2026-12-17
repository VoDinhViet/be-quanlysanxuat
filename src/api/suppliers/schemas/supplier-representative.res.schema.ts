import { z } from 'zod';

export const supplierRepresentativeResSchema = z.object({
  id: z.string(),
  name: z.string(),
  phoneNumber: z.string().nullable(),
  isPrimary: z.boolean(),
});

export type SupplierRepresentativeRes = z.infer<
  typeof supplierRepresentativeResSchema
>;
