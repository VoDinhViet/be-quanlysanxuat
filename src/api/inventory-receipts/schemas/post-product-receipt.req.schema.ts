import { z } from 'zod';

const postProductReceiptLineReqSchema = z.object({
  receiptItemId: z
    .uuid()
    .describe('Id dòng phiếu nhập (inventory_receipt_items)'),
  actualQuantity: z
    .number()
    .nonnegative()
    .describe(
      'SL thực đếm — không lớn hơn SL trên phiếu (E332); thiếu thì phải ghi chú (E333)',
    ),
  note: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .describe(
      'Lý do thiếu — bắt buộc khi actualQuantity nhỏ hơn SL trên phiếu',
    ),
});

export type PostProductReceiptLineReq = z.infer<
  typeof postProductReceiptLineReqSchema
>;

export const postProductReceiptReqSchema = z.object({
  lines: z
    .array(postProductReceiptLineReqSchema)
    .optional()
    .describe(
      'SL thực đếm từng dòng — chỉ dùng cho phiếu PRODUCTION (sau OQC); bỏ qua thì nhập đủ SL trên phiếu',
    ),
});

export type PostProductReceiptReq = z.infer<typeof postProductReceiptReqSchema>;
