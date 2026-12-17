import { z } from 'zod';

import {
  SupplierStatus,
  SupplierType,
} from '../../../database/schemas/index.js';
import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';
import { countryRefResSchema } from './country-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';
import { supplierFileResSchema } from './supplier-file.res.schema.js';
import { supplierGroupRefResSchema } from './supplier-group-ref.res.schema.js';
import { supplierPaymentResSchema } from './supplier-payment.res.schema.js';
import { supplierRepresentativeResSchema } from './supplier-representative.res.schema.js';

export const pageSupplierBaseResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  group: supplierGroupRefResSchema.nullable(),
  type: z.enum(SupplierType),
  taxCode: z.string().nullable(),
  phoneNumber: z.string().nullable(),
  email: z.string().nullable(),
  address: z.string(),
  note: z.string().nullable(),
  logoFile: optionalFileResSchema,
  country: countryRefResSchema.nullable(),
  payment: supplierPaymentResSchema,
  rating: z.coerce.number().nullable(),
  status: z.enum(SupplierStatus),
  internalNote: z.string().nullable(),
  files: z.array(supplierFileResSchema),
  representatives: z.array(supplierRepresentativeResSchema),
  creatorBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export const pageSupplierResSchema = pageSupplierBaseResSchema.transform(
  renameFileRelation('logo'),
);

export type PageSupplierRes = z.infer<typeof pageSupplierResSchema>;
