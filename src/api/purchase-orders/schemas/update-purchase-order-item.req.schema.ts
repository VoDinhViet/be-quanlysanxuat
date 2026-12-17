import { z } from 'zod';

export const updatePurchaseOrderItemReqSchema = z.object({
  quantity: z.number().positive().optional().describe('SL đặt'),
  unitPrice: z.number().positive().optional().describe('Đơn giá'),
  vatPercent: z
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe('Thuế suất VAT (%)'),
  quotationQuantity: z
    .number()
    .positive()
    .optional()
    .describe('SL báo giá theo ĐVBG; chỉ dòng PO có ĐVBG mới sửa được'),
  quantityAdjustmentReason: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .nullable()
    .optional()
    .describe('Lý do điều chỉnh SL'),
});

export type UpdatePurchaseOrderItemReq = z.infer<
  typeof updatePurchaseOrderItemReqSchema
>;
