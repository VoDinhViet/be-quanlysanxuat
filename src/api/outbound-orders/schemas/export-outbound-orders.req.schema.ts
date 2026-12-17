import { z } from 'zod';

import {
  FulfillmentType,
  OutboundOrderInvoiceStatus,
  OutboundOrderStatus,
} from '../../../database/schemas/index.js';

export const exportOutboundOrdersReqSchema = z.object({
  q: z.string().trim().min(1).optional(),
  partnerId: z.uuid().optional(),
  status: z.enum(OutboundOrderStatus).optional(),
  fulfillmentType: z.enum(FulfillmentType).optional(),
  invoiceStatus: z.enum(OutboundOrderInvoiceStatus).optional(),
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

export type ExportOutboundOrdersReq = z.infer<
  typeof exportOutboundOrdersReqSchema
>;
