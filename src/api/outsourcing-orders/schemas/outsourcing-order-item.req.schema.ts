import { z } from 'zod';

export const outsourcingOrderItemReqSchema = z.object({
  productionJobOperationId: z
    .uuid()
    .describe(
      'Công đoạn as-used của Job (production_job_operations); không buộc type=OUTSOURCE hay Job IN_PROGRESS',
    ),
  productionJobId: z
    .uuid()
    .describe('Job sở hữu công đoạn trên (snapshot từ popup)'),
  productionJobBomItemId: z
    .uuid()
    .describe(
      'Node BOM của Job (production_job_bom_items) — productionJobBomItemId từ popup',
    ),
  itemCode: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .describe('Mã hàng gửi (snapshot bomItem.code từ popup)'),
  itemName: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .describe('Tên hàng gửi (snapshot bomItem.name từ popup)'),
  itemId: z
    .uuid()
    .nullable()
    .optional()
    .describe(
      'Item tham khảo của node (itemId từ popup); null với node COMPONENT của Job cũ',
    ),
  operationId: z
    .uuid()
    .nullable()
    .optional()
    .describe(
      'Công đoạn danh mục (operations) — null nếu snapshot mất liên kết',
    ),
  operationCode: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .describe('Mã công đoạn (snapshot từ popup)'),
  operationName: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .describe('Tên công đoạn (snapshot từ popup)'),
  quantity: z.number().positive().describe('SL gửi lần này'),
  weight: z
    .number()
    .min(0)
    .optional()
    .describe(
      'Trọng lượng (kg) — chỉ hiển thị/in phiếu, không tham gia tính tồn',
    ),
  area: z
    .number()
    .min(0)
    .optional()
    .describe(
      'Diện tích (m²) — chỉ hiển thị/in phiếu, không tham gia tính tồn',
    ),
  note: z.string().trim().min(1).max(500).optional().describe('Ghi chú dòng'),
});

export type OutsourcingOrderItemReq = z.infer<
  typeof outsourcingOrderItemReqSchema
>;
