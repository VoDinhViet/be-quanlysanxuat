import { z } from 'zod';

export const rejectNcrReqSchema = z.object({
  reason: z.string().trim().min(1).max(1000).describe('Lý do không duyệt'),
});

export type RejectNcrReq = z.infer<typeof rejectNcrReqSchema>;
