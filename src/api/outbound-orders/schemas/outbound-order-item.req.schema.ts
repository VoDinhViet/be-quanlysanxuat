import { z } from 'zod';

export const outboundOrderItemReqSchema = z
  .object({
    orderItemId: z.uuid().describe('Dòng PO nguồn (order_items) cần giao'),
    productionJobId: z
      .uuid()
      .nullable()
      .optional()
      .describe('Job as-used sản xuất mặt hàng trên (snapshot từ popup)'),
    quantity: z.number().nonnegative().describe('SL giao hàng OK của dòng này'),
    ngQuantity: z
      .number()
      .nonnegative()
      .default(0)
      .describe('SL giao hàng NG của dòng này (tồn NG, chấp nhận đặc biệt)'),
    note: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .nullable()
      .optional()
      .describe('Ghi chú dòng'),
  })
  .refine((item) => item.quantity + item.ngQuantity > 0, {
    message: 'SL giao OK + NG phải lớn hơn 0',
    path: ['quantity'],
  });

export type OutboundOrderItemReq = z.infer<typeof outboundOrderItemReqSchema>;
