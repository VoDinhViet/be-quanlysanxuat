import { z } from 'zod';

import { Currency } from '../../../database/schemas/index.js';
import { supplierRefResSchema } from '../../suppliers/schemas/supplier-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';
import { quotationItemSupplierLastPurchaseResSchema } from './quotation-item-supplier-last-purchase.res.schema.js';
import { fileResSchema } from '../../files/schemas/file.res.schema.js';

export const quotationItemSupplierResSchema = z.object({
  id: z.string(),
  supplier: supplierRefResSchema,
  unitPrice: z.coerce.number().nullable(),
  currency: z.enum(Currency),
  quotationUnit: z.string().nullable(),
  quotationQuantity: z.coerce.number().nullable(),
  leadTimeDays: z.coerce.number().nullable(),
  note: z.string().nullable(),
  lastPurchase: quotationItemSupplierLastPurchaseResSchema.nullable(),
  // Màn so sánh báo giá không nạp quan hệ `selectorBy`, nên field vắng mặt trong response.
  selectorBy: userRefResSchema.nullish(),
  selectedAt: z.coerce.date().nullable(),
  files: z.array(fileResSchema),
});

export type QuotationItemSupplierRes = z.infer<
  typeof quotationItemSupplierResSchema
>;
