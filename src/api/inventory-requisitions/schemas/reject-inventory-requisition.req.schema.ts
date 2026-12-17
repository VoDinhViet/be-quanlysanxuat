import { z } from 'zod';

export const rejectInventoryRequisitionReqSchema = z.object({
  reason: z.string().trim().min(1).max(1000).describe('Lý do từ chối'),
});

export type RejectInventoryRequisitionReq = z.infer<
  typeof rejectInventoryRequisitionReqSchema
>;
