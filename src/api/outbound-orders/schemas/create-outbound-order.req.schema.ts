import { z } from 'zod';

import { FulfillmentType } from '../../../database/schemas/index.js';
import { outboundOrderItemReqSchema } from './outbound-order-item.req.schema.js';

export const createOutboundOrderReqSchema = z.object({
  partnerId: z
    .uuid()
    .describe('Khách hàng — 1 phiếu chỉ giao cho 1 khách hàng'),
  fulfillmentDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .describe('Ngày giao'),
  fulfillmentType: z.enum(FulfillmentType).describe('Hình thức giao'),
  note: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .nullable()
    .optional()
    .describe('Ghi chú'),
  deliveryAddress: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .nullable()
    .optional()
    .describe('Địa chỉ giao hàng'),
  receiverName: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .nullable()
    .optional()
    .describe('Người nhận'),
  receiverPhone: z
    .string()
    .trim()
    .min(1)
    .max(30)
    .nullable()
    .optional()
    .describe('Điện thoại người nhận'),
  vehicle: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .nullable()
    .optional()
    .describe('Phương tiện'),
  items: z.array(outboundOrderItemReqSchema).min(1),
});

export type CreateOutboundOrderReq = z.infer<
  typeof createOutboundOrderReqSchema
>;
