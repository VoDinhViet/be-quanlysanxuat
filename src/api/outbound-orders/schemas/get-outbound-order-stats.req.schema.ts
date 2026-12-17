import { z } from 'zod';

import { FulfillmentType } from '../../../database/schemas/index.js';

// Bộ lọc chung của danh sách DO, không có trạng thái và hóa đơn: mỗi thẻ thống kê tự đếm theo
// trạng thái của nó.
export const getOutboundOrderStatsReqSchema = z.object({
  q: z.string().trim().min(1).optional(),
  partnerId: z.uuid().optional(),
  fulfillmentType: z.enum(FulfillmentType).optional(),
  startDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: fulfillmentDate >= startDate'),
  endDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: fulfillmentDate <= endDate'),
  poNo: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      'Filter: PO của khách hoặc mã đơn hàng (SO) của một dòng trong phiếu',
    ),
  itemCode: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Filter: mã thành phẩm của một dòng trong phiếu'),
  itemName: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Filter: tên thành phẩm của một dòng trong phiếu'),
});

export type GetOutboundOrderStatsReq = z.infer<
  typeof getOutboundOrderStatsReqSchema
>;
