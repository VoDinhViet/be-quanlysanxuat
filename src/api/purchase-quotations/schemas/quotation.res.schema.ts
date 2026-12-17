import { z } from 'zod';

import { PurchaseQuotationStatus } from '../../../database/schemas/index.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';
import { quotationItemResSchema } from './quotation-item.res.schema.js';

export const quotationResSchema = z.object({
  id: z.string(),
  code: z.string(),
  status: z.enum(PurchaseQuotationStatus),
  note: z.string().nullable(),
  exchangeRate: z.coerce.number().nullable(),
  items: z.array(quotationItemResSchema).optional(),
  senderBy: userRefResSchema.nullable(),
  sentAt: z.coerce.date().nullable(),
  approverBy: userRefResSchema.nullable(),
  approvedAt: z.coerce.date().nullable(),
  cancellerBy: userRefResSchema.nullable(),
  cancelledAt: z.coerce.date().nullable(),
  cancellationReason: z.string().nullable(),
  creatorBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type QuotationRes = z.infer<typeof quotationResSchema>;
