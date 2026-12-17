import { z } from 'zod';

import { PurchaseQuotationStatus } from '../../../database/schemas/index.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';

export const pageQuotationResSchema = z.object({
  id: z.string(),
  code: z.string(),
  status: z.enum(PurchaseQuotationStatus),
  note: z.string().nullable(),
  itemCount: z.coerce.number(),
  creatorBy: userRefResSchema.nullable(),
  sentAt: z.coerce.date().nullable(),
  approverBy: userRefResSchema.nullable(),
  approvedAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type PageQuotationRes = z.infer<typeof pageQuotationResSchema>;
