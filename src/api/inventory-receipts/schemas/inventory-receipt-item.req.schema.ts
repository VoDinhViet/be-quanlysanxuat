import { z } from 'zod';

export const inventoryReceiptItemReqSchema = z.object({
  itemId: z.uuid().describe('Id mặt hàng (item)'),
  purchaseOrderItemId: z
    .uuid()
    .optional()
    .describe(
      'Dòng đơn mua tương ứng — PO phải ORDERED; mọi dòng của một phiếu phải cùng nhà cung cấp',
    ),
  unitId: z
    .uuid()
    .optional()
    .describe(
      'Đơn vị nhập liệu — mặc định đơn vị gốc của item; phải có trong item_units nếu khác',
    ),
  quantity: z.number().positive().describe('Số lượng theo unitId'),
  quotationQuantity: z
    .number()
    .positive()
    .optional()
    .describe(
      'SL thực tế theo ĐVBG của dòng PO (bắt buộc khi dòng PO có ĐVBG, bỏ qua nếu không)',
    ),
  unitPrice: z
    .number()
    .min(0)
    .optional()
    .describe('Đơn giá — chỉ để ghi kèm, không tổng hợp'),
  note: z.string().trim().min(1).max(500).optional(),
});

export type InventoryReceiptItemReq = z.infer<
  typeof inventoryReceiptItemReqSchema
>;
