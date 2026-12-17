import { z } from 'zod';

export const updatePurchaseOrderAdvancePaymentReqSchema = z.object({
  advancePaymentAmount: z
    .number()
    .min(0)
    .describe('Tiền đã tạm ứng/thanh toán trước cho NCC (VNĐ), 0 = không có'),
  advancePaymentNote: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .nullable()
    .optional()
    .describe('Diễn giải tạm ứng'),
});

export type UpdatePurchaseOrderAdvancePaymentReq = z.infer<
  typeof updatePurchaseOrderAdvancePaymentReqSchema
>;
