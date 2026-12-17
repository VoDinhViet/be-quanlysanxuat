import type { z } from 'zod';

import { purchaseOrderResSchema } from '../../purchase-orders/schemas/purchase-order.res.schema.js';

export const paymentRequestPurchaseOrderRefResSchema =
  purchaseOrderResSchema.pick({
    id: true,
    code: true,
    orderDate: true,
    paymentTerm: true,
    expectedDate: true,
    assignedUser: true,
  });

export type PaymentRequestPurchaseOrderRefRes = z.infer<
  typeof paymentRequestPurchaseOrderRefResSchema
>;
