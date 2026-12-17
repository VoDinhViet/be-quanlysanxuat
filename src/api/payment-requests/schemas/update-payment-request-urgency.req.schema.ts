import { z } from 'zod';

export const updatePaymentRequestUrgencyReqSchema = z.object({
  isUrgent: z
    .boolean()
    .describe('true = yêu cầu thanh toán gấp, false = bình thường'),
});

export type UpdatePaymentRequestUrgencyReq = z.infer<
  typeof updatePaymentRequestUrgencyReqSchema
>;
