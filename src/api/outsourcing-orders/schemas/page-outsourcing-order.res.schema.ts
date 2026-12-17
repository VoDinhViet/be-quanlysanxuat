import { z } from 'zod';

import {
  OutsourcingOrderOrigin,
  OutsourcingOrderStatus,
} from '../../../database/schemas/index.js';
import { supplierRefResSchema } from '../../suppliers/schemas/supplier-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';

export const pageOutsourcingOrderResSchema = z.object({
  id: z.string(),
  code: z.string(),
  supplier: supplierRefResSchema,
  sendDate: z.coerce.date(),
  expectedReturnDate: z.coerce.date().nullable(),
  origin: z.enum(OutsourcingOrderOrigin),
  status: z.enum(OutsourcingOrderStatus),
  note: z.string().nullable(),
  creatorBy: userRefResSchema.nullable(),
  totalQuantity: z.coerce.number(),
  receivedQuantity: z.coerce.number(),
  remainingQuantity: z.coerce.number(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type PageOutsourcingOrderRes = z.infer<
  typeof pageOutsourcingOrderResSchema
>;
