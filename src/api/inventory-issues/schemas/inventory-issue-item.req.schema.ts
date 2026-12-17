import { z } from 'zod';

export const inventoryIssueItemReqSchema = z.object({
  itemId: z.uuid().describe('Id mặt hàng (item)'),
  unitId: z
    .uuid()
    .optional()
    .describe(
      'Đơn vị nhập liệu — mặc định đơn vị gốc của item; phải có trong item_units nếu khác',
    ),
  quantity: z.number().positive().describe('Số lượng theo unitId'),
  orderItemId: z
    .uuid()
    .optional()
    .describe(
      'Dòng đơn hàng (order_items) được giao — chỉ hợp lệ khi item là FG; itemId phải khớp dòng đơn hàng đó',
    ),
  note: z.string().trim().min(1).max(500).optional(),
});

export type InventoryIssueItemReq = z.infer<typeof inventoryIssueItemReqSchema>;
