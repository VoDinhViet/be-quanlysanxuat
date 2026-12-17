import { z } from 'zod';

export const getQuotationLastPurchasesReqSchema = z.object({
  itemIds: z
    .string()
    .transform((value) => value.split(','))
    .pipe(z.array(z.uuid()))
    .describe('Các vật tư cần tra giá mua gần nhất'),
});

export type GetQuotationLastPurchasesReq = z.infer<
  typeof getQuotationLastPurchasesReqSchema
>;
