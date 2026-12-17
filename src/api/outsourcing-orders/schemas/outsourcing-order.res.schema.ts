import { z } from 'zod';

import {
  OutsourcingOrderOrigin,
  OutsourcingOrderStatus,
} from '../../../database/schemas/index.js';
import { supplierRefResSchema } from '../../suppliers/schemas/supplier-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';

export const outsourcingOrderResSchema = z.object({
  id: z.string(),
  code: z.string(),
  supplier: supplierRefResSchema,
  sendDate: z.coerce.date(),
  expectedReturnDate: z.coerce.date().nullable(),
  origin: z.enum(OutsourcingOrderOrigin),
  status: z.enum(OutsourcingOrderStatus),
  totalQuantity: z.coerce.number(),
  receivedQuantity: z.coerce.number(),
  remainingQuantity: z.coerce.number(),
  hasActiveReceipts: z.boolean(),
  note: z.string().nullable(),
  creatorBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  posterBy: userRefResSchema.nullable(),
  postedAt: z.coerce.date().nullable(),
  submittedAt: z.coerce.date().nullable(),
  approverBy: userRefResSchema.nullable(),
  approvedAt: z.coerce.date().nullable(),
  rejecterBy: userRefResSchema.nullable(),
  rejectedAt: z.coerce.date().nullable(),
  rejectionReason: z.string().nullable(),
});

export type OutsourcingOrderRes = z.infer<typeof outsourcingOrderResSchema>;
