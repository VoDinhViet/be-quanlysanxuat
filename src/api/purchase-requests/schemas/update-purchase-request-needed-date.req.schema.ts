import { z } from 'zod';

export const updatePurchaseRequestNeededDateReqSchema = z.object({
  neededDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .describe('Ngày cần vật tư'),
});

export type UpdatePurchaseRequestNeededDateReq = z.infer<
  typeof updatePurchaseRequestNeededDateReqSchema
>;
