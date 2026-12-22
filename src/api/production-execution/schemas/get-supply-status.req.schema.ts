import { z } from 'zod';

export const getSupplyStatusReqSchema = z.object({
  quantity: z.coerce
    .number()
    .min(0)
    .default(0)
    .describe('SL đạt + NG sắp báo cáo'),
});

export type GetSupplyStatusReq = z.infer<typeof getSupplyStatusReqSchema>;
