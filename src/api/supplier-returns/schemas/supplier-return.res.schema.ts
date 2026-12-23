import { z } from 'zod';

import { fileResSchema } from '../../files/schemas/file.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';
import { supplierReturnBaseResSchema } from './supplier-return-base.res.schema.js';

export const supplierReturnResSchema = supplierReturnBaseResSchema.extend({
  posterBy: userRefResSchema.nullable(),
  postedAt: z.coerce.date().nullable(),
  returnReason: z.string().nullable(),
  postNote: z.string().nullable(),
  files: z.array(fileResSchema),
});

export type SupplierReturnRes = z.infer<typeof supplierReturnResSchema>;
