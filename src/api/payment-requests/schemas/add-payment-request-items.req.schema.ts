import { z } from 'zod';

import { paymentRequestItemReqSchema } from './payment-request-item.req.schema.js';

export const addPaymentRequestItemsReqSchema = z.object({
  items: z
    .array(paymentRequestItemReqSchema)
    .min(1)
    .refine(
      (requestItems) =>
        new Set(requestItems.map((item) => item.inventoryReceiptItemId))
          .size === requestItems.length,
      { error: 'Dòng phiếu nhập bị trùng' },
    ),
});

export type AddPaymentRequestItemsReq = z.infer<
  typeof addPaymentRequestItemsReqSchema
>;
