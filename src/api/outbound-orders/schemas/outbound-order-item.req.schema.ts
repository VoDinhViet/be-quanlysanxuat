import { z } from 'zod';

export const outboundOrderItemReqSchema = z.object({
  orderItemId: z.uuid().describe('Dòng PO nguồn (order_items) cần giao'),
  productionJobId: z
    .uuid()
    .nullable()
    .optional()
    .describe('Job as-used sản xuất mặt hàng trên (snapshot từ popup)'),
  quantity: z.number().positive().describe('SL giao dòng này'),
  note: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .nullable()
    .optional()
    .describe('Ghi chú dòng'),
});

export type OutboundOrderItemReq = z.infer<typeof outboundOrderItemReqSchema>;
