import { z } from 'zod';

import {
  PaymentTerm,
  PurchaseOrderStatus,
  PurchaseQuotationStatus,
} from '../../../database/schemas/index.js';
import { PurchaseOrderProgress } from '../purchase-orders.constant.js';
import { quotationRefResSchema } from '../../purchase-quotations/schemas/quotation-ref.res.schema.js';
import { supplierRefResSchema } from '../../suppliers/schemas/supplier-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';
import { purchaseOrderAmountsResSchema } from './purchase-order-amounts.res.schema.js';
import { purchaseOrderItemResSchema } from './purchase-order-item.res.schema.js';

export const orderBlockerResSchema = z.object({
  id: z.string(),
  code: z.string(),
});

export type OrderBlockerRes = z.infer<typeof orderBlockerResSchema>;

export const purchaseOrderResSchema = purchaseOrderAmountsResSchema.extend({
  id: z.string(),
  code: z.string(),
  supplier: supplierRefResSchema,
  status: z.enum(PurchaseOrderStatus),
  orderDate: z.coerce.date(),
  expectedDate: z.coerce.date().nullable(),
  assignedUser: userRefResSchema.nullable(),
  paymentTerm: z.enum(PaymentTerm).nullable(),
  note: z.string().nullable(),
  totalAmount: z.coerce.number(),
  earlyCloseTotalAmount: z.coerce.number().nullable(),
  balanceDue: z.coerce.number(),
  quotation: quotationRefResSchema.nullable(),
  quotationStatus: z.enum(PurchaseQuotationStatus).nullable(),
  canReopenQuotation: z.boolean(),
  reopenBlockedBy: z.array(orderBlockerResSchema),
  items: z.array(purchaseOrderItemResSchema),
  ordererBy: userRefResSchema.nullable(),
  orderedAt: z.coerce.date().nullable(),
  cancellerBy: userRefResSchema.nullable(),
  cancelledAt: z.coerce.date().nullable(),
  cancellationReason: z.string().nullable(),
  closerBy: userRefResSchema.nullable(),
  closedAt: z.coerce.date().nullable(),
  closureReason: z.string().nullable(),
  progress: z.enum(PurchaseOrderProgress),
  canClose: z.boolean(),
  closeBlockedBy: z.array(orderBlockerResSchema),
  cancelBlockedBy: z.array(orderBlockerResSchema),
  creatorBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type PurchaseOrderRes = z.infer<typeof purchaseOrderResSchema>;
