import { z } from 'zod';

import { Currency, PaymentTerm } from '../../../database/schemas/index.js';

export const updatePurchaseOrderReqSchema = z.object({
  expectedDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Ngày giao dự kiến'),
  assignedUserId: z.uuid().nullable().optional().describe('Người phụ trách'),
  paymentTerm: z
    .enum(PaymentTerm)
    .nullable()
    .optional()
    .describe('Điều khoản thanh toán'),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
  currency: z
    .enum(Currency)
    .optional()
    .describe(
      'Đổi tiền tệ thì đơn giá và chi phí khác quy đổi theo tỷ giá; đơn đã ghi tạm ứng thì không đổi được',
    ),
  exchangeRate: z
    .number()
    .min(0.000001)
    .optional()
    .describe('VND cho 1 USD của đơn USD; đơn VND luôn là 1'),
  otherCost: z
    .number()
    .min(0)
    .optional()
    .describe('Chi phí khác của cả đơn, theo tiền tệ đơn'),
  otherCostNote: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .nullable()
    .optional()
    .describe('Diễn giải chi phí khác'),
});

export type UpdatePurchaseOrderReq = z.infer<
  typeof updatePurchaseOrderReqSchema
>;
