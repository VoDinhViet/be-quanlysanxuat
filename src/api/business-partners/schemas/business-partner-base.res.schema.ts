import { z } from 'zod';

import { PartnerStatus } from '../../../database/schemas/index.js';

export const businessPartnerBaseResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  taxCode: z.string().nullable(),
  phoneNumber: z.string().nullable(),
  email: z.string().nullable(),
  address: z.string().nullable(),
  note: z.string().nullable(),
  status: z.enum(PartnerStatus),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type BusinessPartnerBaseRes = z.infer<
  typeof businessPartnerBaseResSchema
>;
