import { z } from 'zod';

import { supplierReturnBaseResSchema } from './supplier-return-base.res.schema.js';

export const pageSupplierReturnResSchema = supplierReturnBaseResSchema;

export type PageSupplierReturnRes = z.infer<typeof pageSupplierReturnResSchema>;
