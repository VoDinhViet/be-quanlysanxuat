import { z } from 'zod';

import {
  Currency,
  PaymentTerm,
  PurchaseOrderStatus,
} from '../../../database/schemas/index.js';
import { PurchaseOrderProgress } from '../purchase-orders.constant.js';
import { purchaseRequestRefResSchema } from '../../purchase-requests/schemas/purchase-request-ref.res.schema.js';
import { quotationRefResSchema } from '../../purchase-quotations/schemas/quotation-ref.res.schema.js';
import { supplierRefResSchema } from '../../suppliers/schemas/supplier-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';

export const pagePurchaseOrderResSchema = z.object({
  id: z.string(),
  code: z.string(),
  supplier: supplierRefResSchema,
  status: z.enum(PurchaseOrderStatus),
  orderDate: z.coerce.date(),
  expectedDate: z.coerce.date().nullable(),
  assignedUser: userRefResSchema.nullable(),
  paymentTerm: z.enum(PaymentTerm).nullable(),
  itemCount: z.coerce.number(),
  currency: z.enum(Currency),
  exchangeRate: z.coerce.number(),
  totalAmount: z.coerce.number(),
  progress: z.enum(PurchaseOrderProgress),
  purchaseRequests: z.array(purchaseRequestRefResSchema),
  quotation: quotationRefResSchema.nullable(),
  closedAt: z.coerce.date().nullable(),
  ordererBy: userRefResSchema.nullable(),
  orderedAt: z.coerce.date().nullable(),
  cancellerBy: userRefResSchema.nullable(),
  cancelledAt: z.coerce.date().nullable(),
  creatorBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type PagePurchaseOrderRes = z.infer<typeof pagePurchaseOrderResSchema>;
