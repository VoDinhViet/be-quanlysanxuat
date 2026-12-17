import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import {
  FulfillmentType,
  OutboundOrderInvoiceStatus,
  OutboundOrderStatus,
} from '../../../database/schemas/index.js';

export const getOutboundOrdersReqSchema = pageOptionsSchema.extend({
  partnerId: z.uuid().optional(),
  status: z.enum(OutboundOrderStatus).optional(),
  fulfillmentType: z.enum(FulfillmentType).optional(),
  invoiceStatus: z
    .enum(OutboundOrderInvoiceStatus)
    .optional()
    .describe(
      'Trạng thái hóa đơn. DO chưa giao luôn là NOT_ISSUED, nên lọc "chưa xuất" cần kèm status=DELIVERED',
    ),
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

export type GetOutboundOrdersReq = z.infer<typeof getOutboundOrdersReqSchema>;
