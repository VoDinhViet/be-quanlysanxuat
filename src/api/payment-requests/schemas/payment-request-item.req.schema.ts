import { z } from 'zod';

export const paymentRequestItemReqSchema = z.object({
  inventoryReceiptItemId: z.uuid(),
  billedQuantity: z.number().positive(),
});

export type PaymentRequestItemReq = z.infer<typeof paymentRequestItemReqSchema>;
