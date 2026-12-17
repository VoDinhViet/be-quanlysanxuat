import { z } from 'zod';

import { fileResSchema } from '../../files/schemas/file.res.schema.js';

export const supplierFileResSchema = z.object({
  id: z.string(),
  file: fileResSchema,
});

export type SupplierFileRes = z.infer<typeof supplierFileResSchema>;
