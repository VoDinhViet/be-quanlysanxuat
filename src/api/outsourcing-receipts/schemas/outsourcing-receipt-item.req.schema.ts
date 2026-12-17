import { z } from 'zod';

export const outsourcingReceiptItemReqSchema = z.object({
  outsourcingOrderItemId: z
    .uuid()
    .describe(
      'Dòng OS-OUT nguồn (outsourcing_order_items) — phải thuộc phiếu POSTED, cùng NCC với header',
    ),
  quantity: z.number().positive().describe('SL nhận đợt này'),
  weight: z
    .number()
    .min(0)
    .optional()
    .describe('Trọng lượng (kg) — mặc định lấy theo dòng OS-OUT, có thể sửa'),
  area: z
    .number()
    .min(0)
    .optional()
    .describe('Diện tích (m²) — mặc định lấy theo dòng OS-OUT, có thể sửa'),
  note: z.string().trim().min(1).max(500).optional().describe('Ghi chú dòng'),
});

export type OutsourcingReceiptItemReq = z.infer<
  typeof outsourcingReceiptItemReqSchema
>;
