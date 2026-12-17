import { z } from 'zod';

export const createInventoryRequisitionItemReqSchema = z.object({
  itemId: z.uuid().describe('Id vật tư — bắt buộc type = SUPPLY'),
  unitId: z
    .uuid()
    .optional()
    .describe(
      'Đơn vị nhập liệu — mặc định đơn vị gốc của item; phải có trong item_units nếu khác',
    ),
  quantity: z.number().positive().describe('SL lãnh theo unitId'),
  note: z.string().trim().min(1).max(500).nullable().optional(),
});

export type CreateInventoryRequisitionItemReq = z.infer<
  typeof createInventoryRequisitionItemReqSchema
>;
