import { z } from 'zod';

export const updateOrderBuyerPoReqSchema = z.object({
  buyerPoNo: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .describe(
      'Số PO của khách hàng — khác mã đơn nội bộ do hệ thống sinh; ghi đè số PO hiện có',
    ),
});

export type UpdateOrderBuyerPoReq = z.infer<typeof updateOrderBuyerPoReqSchema>;
