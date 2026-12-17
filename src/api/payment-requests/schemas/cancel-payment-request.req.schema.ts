import { z } from 'zod';

export const cancelPaymentRequestReqSchema = z.object({
  reason: z.string().trim().min(1).max(1000).describe('Lý do huỷ'),
});

export type CancelPaymentRequestReq = z.infer<
  typeof cancelPaymentRequestReqSchema
>;
