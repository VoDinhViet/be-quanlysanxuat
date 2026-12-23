import { z } from 'zod';

import {
  Currency,
  PaymentRequestStatus,
} from '../../../database/schemas/index.js';
import { paymentRequestPurchaseOrderRefResSchema } from './payment-request-purchase-order-ref.res.schema.js';
import { paymentRequestSupplierRefResSchema } from './payment-request-supplier-ref.res.schema.js';

export const pagePaymentRequestResSchema = z.object({
  id: z.string(),
  code: z.string(),
  purchaseOrders: z.array(
    paymentRequestPurchaseOrderRefResSchema.omit({ assignedUser: true }),
  ),
  supplier: paymentRequestSupplierRefResSchema,
  currency: z.enum(Currency),
  exchangeRate: z.coerce.number(),
  purchaseOrderTotalAmount: z.coerce.number(),
  advancePaymentAmount: z.coerce.number(),
  requestedAmount: z.coerce.number(),
  extraCost: z.coerce.number(),
  extraCostNote: z.string().nullable().optional(),
  supplierInvoiceNo: z.string().nullable(),
  isUrgent: z.boolean(),
  status: z.enum(PaymentRequestStatus),
  createdAt: z.coerce.date(),
  staleRejectionDays: z.number().nullable(),
});

export type PagePaymentRequestRes = z.infer<typeof pagePaymentRequestResSchema>;
