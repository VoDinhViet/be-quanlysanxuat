import { z } from 'zod';

import {
  Currency,
  OrderDiscountType,
  OrderStatus,
  PaymentTerm,
} from '../../../database/schemas/index.js';
import { orderItemReqSchema } from './order-item.req.schema.js';

export const createOrderReqSchema = z.object({
  partnerId: z
    .uuid()
    .nullable()
    .optional()
    .describe('BusinessPartner (khách hàng) id — optional temporarily'),
  partnerPersonId: z
    .uuid()
    .nullable()
    .optional()
    .describe(
      'Người liên hệ (partner_people.id) — phải thuộc khách hàng của đơn',
    ),
  assignedUserId: z
    .uuid()
    .nullable()
    .optional()
    .describe('Nhân viên kinh doanh (users.id) id'),
  orderDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .describe('Ngày đặt hàng'),
  dueDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .describe('Ngày giao hàng yêu cầu'),
  buyerPoNo: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .nullable()
    .optional()
    .describe(
      'Số PO của khách hàng (user tự nhập) — khác mã đơn nội bộ do hệ thống sinh',
    ),
  consigneeAddress: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .nullable()
    .optional()
    .describe(
      'Địa chỉ người nhận hàng — có thể khác khách hàng đặt đơn (đại lý/đối tác)',
    ),
  paymentTerm: z.enum(PaymentTerm).nullable().optional(),
  currency: z.enum(Currency).optional().describe('Defaults to VND'),
  exchangeRate: z
    .number()
    .min(0.000001)
    .optional()
    .describe(
      'Defaults to 1. Must be positive — dashboard totals convert every order to VND via total * exchangeRate.',
    ),
  discountType: z
    .enum(OrderDiscountType)
    .optional()
    .describe('Defaults to PERCENT'),
  discountValue: z
    .number()
    .min(0)
    .optional()
    .describe(
      'Chiết khấu đơn — % hoặc số tiền tuỳ discountType; defaults to 0',
    ),
  vatPercent: z
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe('Thuế VAT (%); defaults to 0'),
  shippingFee: z
    .number()
    .min(0)
    .optional()
    .describe('Phí vận chuyển; defaults to 0'),
  status: z
    .enum(OrderStatus)
    .optional()
    .describe(
      'Defaults to DRAFT. Cannot be set to AWAITING_PRODUCTION or REJECTED.',
    ),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
  internalNote: z.string().trim().min(1).max(1000).nullable().optional(),
  items: z.array(orderItemReqSchema).optional(),
  fileIds: z
    .array(z.uuid())
    .optional()
    .describe('File ids (from POST /files, type=ORDER_DOCUMENT)'),
});

export type CreateOrderReq = z.infer<typeof createOrderReqSchema>;
