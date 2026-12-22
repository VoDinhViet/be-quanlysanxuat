import { z } from 'zod';

export const correctReceiptItemReqSchema = z.object({
  quantity: z.number().min(0).describe('SL thực tế đúng'),
  quotationQuantity: z
    .number()
    .min(0)
    .optional()
    .describe('SL đúng theo ĐVBG — bắt buộc khi dòng PO có ĐVBG (E315)'),
  reason: z.string().trim().min(1).max(500),
});

export type CorrectReceiptItemReq = z.infer<typeof correctReceiptItemReqSchema>;
