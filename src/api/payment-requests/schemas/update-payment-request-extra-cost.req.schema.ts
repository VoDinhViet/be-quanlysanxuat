import { z } from 'zod';

export const updatePaymentRequestExtraCostReqSchema = z.object({
  extraCost: z
    .number()
    .min(-1_000_000_000_000)
    .max(1_000_000_000_000)
    .optional()
    .describe(
      'Số tiền phát sinh sau khi đặt hàng, âm là giảm trừ; bỏ trống coi như 0 (xoá chi phí phát sinh)',
    ),
  extraCostNote: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .nullable()
    .optional()
    .describe('Diễn giải / lý do chi phí phát sinh sau đặt hàng'),
});

export type UpdatePaymentRequestExtraCostReq = z.infer<
  typeof updatePaymentRequestExtraCostReqSchema
>;
