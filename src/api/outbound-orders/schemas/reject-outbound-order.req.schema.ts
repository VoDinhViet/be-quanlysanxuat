import { z } from 'zod';

export const rejectOutboundOrderReqSchema = z.object({
  reason: z.string().trim().min(1).max(1000).describe('Lý do từ chối'),
});

export type RejectOutboundOrderReq = z.infer<
  typeof rejectOutboundOrderReqSchema
>;
