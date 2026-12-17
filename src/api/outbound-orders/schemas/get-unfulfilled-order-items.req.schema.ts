import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';

export const getUnfulfilledOrderItemsReqSchema = pageOptionsSchema.extend({
  // Bước "Chọn PO/Job cần giao" của Tạo DO không khoá khách hàng ở BE; popup trên trang Sửa DO
  // truyền sẵn `partnerId` của phiếu để mọi dòng thêm mới cùng một khách.
  partnerId: z.uuid().optional().describe('Chỉ lấy dòng PO của khách hàng này'),
  poNo: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Số PO của khách hàng hoặc mã đơn hàng (SO) chứa từ khoá'),
  jobCode: z.string().trim().min(1).optional().describe('Mã Job chứa từ khoá'),
  itemKeyword: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Mã / tên / phiên bản thành phẩm chứa từ khoá'),
  deliverableOnly: z
    .stringbool()
    .optional()
    .describe('Chỉ lấy dòng còn có thể giao (Tồn TP − Đã giữ > 0)'),
  // Cùng lý do `excludeOutboundOrderId` ở `getOutboundHeldQuantities` (`outbound-orders.query.ts`).
  excludeOutboundOrderId: z
    .uuid()
    .optional()
    .describe('Loại phiếu này khỏi tính "Đã giữ" (đang Sửa chính phiếu này)'),
});

export type GetUnfulfilledOrderItemsReq = z.infer<
  typeof getUnfulfilledOrderItemsReqSchema
>;
