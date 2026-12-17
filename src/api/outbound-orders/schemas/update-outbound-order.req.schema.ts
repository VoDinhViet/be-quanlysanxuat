import { z } from 'zod';

import { FulfillmentType } from '../../../database/schemas/index.js';
import { outboundOrderItemReqSchema } from './outbound-order-item.req.schema.js';

// Chỉ hợp lệ khi phiếu còn DRAFT (`E259`). Không có `partnerId` vì bất biến (1 phiếu = 1 khách
// hàng, xem `outbound_orders`). `items` là replace-all, phải gửi lại toàn bộ dòng.
export const updateOutboundOrderReqSchema = z.object({
  fulfillmentDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Ngày giao'),
  fulfillmentType: z
    .enum(FulfillmentType)
    .optional()
    .describe('Hình thức giao'),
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
  items: z
    .array(outboundOrderItemReqSchema)
    .min(1)
    .describe(
      'Dòng giao hàng — replace-all, phải gửi lại toàn bộ; khách hàng của phiếu không sửa được',
    ),
});

export type UpdateOutboundOrderReq = z.infer<
  typeof updateOutboundOrderReqSchema
>;
