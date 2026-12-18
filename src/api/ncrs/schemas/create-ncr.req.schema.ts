import { z } from 'zod';

import { NcrType } from '../../../database/schemas/index.js';

export const createNcrReqSchema = z.object({
  type: z.enum(NcrType).describe('INTERNAL = NCR-NB, PARTNER = NCR-KH'),
  itemId: z.uuid().describe('Sản phẩm — 1 NCR = 1 sản phẩm'),
  partnerId: z.uuid().optional().describe('Khách hàng — bắt buộc với NCR-KH'),
  orderId: z
    .uuid()
    .optional()
    .describe('Đơn hàng liên quan — cần có mới tạo được LSX phụ'),
  productionJobId: z.uuid().optional().describe('Job liên quan (tuỳ chọn)'),
  productionJobOperationId: z
    .uuid()
    .optional()
    .describe(
      'Công đoạn của Job gây NCR: Job, đơn hàng và sản phẩm lấy theo công đoạn, SL NG mặc định là NG chưa được NCR nào phủ',
    ),
  departmentId: z
    .uuid()
    .optional()
    .describe('Bộ phận phát sinh NCR — bắt buộc với NCR-KH'),
  ngQty: z.number().min(0).optional().describe('SL hàng lỗi (mặc định 0)'),
  defectDescription: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .optional()
    .describe('Mô tả lỗi'),
});

export type CreateNcrReq = z.infer<typeof createNcrReqSchema>;
