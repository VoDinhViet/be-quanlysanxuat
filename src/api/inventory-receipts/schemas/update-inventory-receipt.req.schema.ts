import { z } from 'zod';

import { InventoryReceiptType } from '../../../database/schemas/index.js';
import { inventoryReceiptItemReqSchema } from './inventory-receipt-item.req.schema.js';

export const updateInventoryReceiptReqSchema = z.object({
  receiptType: z.enum(InventoryReceiptType).optional(),
  receiptDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional(),
  supplierId: z
    .uuid()
    .nullable()
    .optional()
    .describe('Loại trừ lẫn nhau với partnerId (E253)'),
  partnerId: z
    .uuid()
    .nullable()
    .optional()
    .describe('Loại trừ lẫn nhau với supplierId (E253)'),
  purchaseRequestId: z.uuid().nullable().optional(),
  productionOrderId: z.uuid().nullable().optional(),
  productionJobId: z
    .uuid()
    .nullable()
    .optional()
    .describe('Job liên quan — bắt buộc khi receiptType=PRODUCTION (E179)'),
  requiresIqc: z
    .boolean()
    .optional()
    .describe(
      'Yêu cầu kiểm tra chất lượng (IQC) — quyết định `confirm` chuyển phiếu sang PENDING_IQC hay PENDING_RECEIPT',
    ),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
  reason: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .nullable()
    .optional()
    .describe(
      'PO / Lý do nhập — bắt buộc khi receiptType=OTHER (E293), có thể nhập khi RETURN (nhập từ khách hàng; FE yêu cầu khi tạo), không dùng cho các loại khác',
    ),
  items: z.array(inventoryReceiptItemReqSchema).min(1),
});

export type UpdateInventoryReceiptReq = z.infer<
  typeof updateInventoryReceiptReqSchema
>;
