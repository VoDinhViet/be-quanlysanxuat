import { z } from 'zod';

export const rejectOutsourcingOrderReqSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .describe('Lý do từ chối phiếu gia công ngoài'),
});

export type RejectOutsourcingOrderReq = z.infer<
  typeof rejectOutsourcingOrderReqSchema
>;
