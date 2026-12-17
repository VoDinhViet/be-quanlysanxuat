import { z } from 'zod';

export const inventoryAdjustmentItemReqSchema = z.object({
  itemId: z.uuid().describe('Id mặt hàng (item)'),
  unitId: z
    .uuid()
    .optional()
    .describe(
      'Đơn vị nhập liệu — mặc định đơn vị gốc của item, chỉ để hiển thị',
    ),
  quantity: z
    .number()
    .positive()
    .describe('Số lượng — dấu suy từ adjustmentType'),
  note: z.string().trim().min(1).max(500).optional(),
});

export type InventoryAdjustmentItemReq = z.infer<
  typeof inventoryAdjustmentItemReqSchema
>;
