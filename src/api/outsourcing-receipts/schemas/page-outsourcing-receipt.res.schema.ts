import { z } from 'zod';

import { OutsourcingReceiptStatus } from '../../../database/schemas/index.js';
import { supplierRefResSchema } from '../../suppliers/schemas/supplier-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';

export const pageOutsourcingReceiptResSchema = z.object({
  id: z.string(),
  code: z.string(),
  supplier: supplierRefResSchema,
  receiptDate: z.coerce.date(),
  requiresIqc: z.boolean(),
  status: z.enum(OutsourcingReceiptStatus),
  note: z.string().nullable(),
  creatorBy: userRefResSchema.nullable(),
  totalQuantity: z.coerce.number(),
  returnedQuantity: z.coerce.number(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type PageOutsourcingReceiptRes = z.infer<
  typeof pageOutsourcingReceiptResSchema
>;
