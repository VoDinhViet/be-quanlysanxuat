import { z } from 'zod';

export const paymentRequestItemReqSchema = z.object({
  inventoryReceiptItemId: z.uuid(),
  // Theo ĐVBG nếu dòng PO có.
  billedQuantity: z.number().positive(),
});

export type PaymentRequestItemReq = z.infer<typeof paymentRequestItemReqSchema>;
