import { z } from 'zod';

import {
  InventoryReceiptAssetType,
  InventoryReceiptType,
} from '../../../database/schemas/index.js';
import { inventoryReceiptItemReqSchema } from './inventory-receipt-item.req.schema.js';

export const createInventoryReceiptReqSchema = z.object({
  receiptType: z.enum(InventoryReceiptType),
  assetType: z
    .enum(InventoryReceiptAssetType)
    .optional()
    .describe('Phân loại tài sản — mặc định COMPANY nếu bỏ trống'),
  receiptDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .describe('Ngày chứng từ'),
  supplierId: z
    .uuid()
    .optional()
    .describe(
      'Nhà cung cấp đã giao (receiptType=PURCHASE) — loại trừ lẫn nhau với partnerId',
    ),
  partnerId: z
    .uuid()
    .optional()
    .describe(
      'Khách hàng gửi trả (receiptType=RETURN) — loại trừ lẫn nhau với supplierId (E253)',
    ),
  purchaseRequestId: z
    .uuid()
    .optional()
    .describe('Đề xuất mua hàng đã sinh ra nhu cầu nhập'),
  productionOrderId: z.uuid().optional().describe('LSX liên quan (tuỳ chọn)'),
  productionJobId: z
    .uuid()
    .optional()
    .describe(
      'Job liên quan — bắt buộc khi receiptType=PRODUCTION (E179), dùng để gate nhập kho theo OQC PASS',
    ),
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

export type CreateInventoryReceiptReq = z.infer<
  typeof createInventoryReceiptReqSchema
>;
