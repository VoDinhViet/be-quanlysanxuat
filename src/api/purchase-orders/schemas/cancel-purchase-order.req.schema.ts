import { z } from 'zod';

export const cancelPurchaseOrderReqSchema = z.object({
  reason: z.string().trim().min(1).max(1000).describe('Lý do huỷ'),
  reopenQuotation: z
    .boolean()
    .optional()
    .describe(
      'Mở lại RFQ sinh ra PO này (APPROVED → DRAFT) để sửa giá và duyệt lại. Bỏ trống/false = chỉ huỷ PO, RFQ giữ nguyên. Bỏ qua nếu PO không thuộc RFQ APPROVED; bị chặn nếu RFQ còn PO ORDERED khác (E133)',
    ),
});

export type CancelPurchaseOrderReq = z.infer<
  typeof cancelPurchaseOrderReqSchema
>;
