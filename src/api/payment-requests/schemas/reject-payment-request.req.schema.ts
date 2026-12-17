import { z } from 'zod';

export const rejectPaymentRequestReqSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .describe('Lý do từ chối thanh toán'),
});

export type RejectPaymentRequestReq = z.infer<
  typeof rejectPaymentRequestReqSchema
>;
