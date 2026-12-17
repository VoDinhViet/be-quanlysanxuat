import { z } from 'zod';

export const completeOrderReqSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .describe('Lý do hoàn thành đơn khi chưa giao đủ số lượng đặt'),
});

export type CompleteOrderReq = z.infer<typeof completeOrderReqSchema>;
