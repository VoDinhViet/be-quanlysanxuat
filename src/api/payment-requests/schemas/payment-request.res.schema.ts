import { z } from 'zod';

import { PaymentRequestStatus } from '../../../database/schemas/index.js';
import { fileResSchema } from '../../files/schemas/file.res.schema.js';
import { purchaseOrderAmountsResSchema } from '../../purchase-orders/schemas/purchase-order-amounts.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';
import { paymentRequestItemResSchema } from './payment-request-item.res.schema.js';
import { paymentRequestPurchaseOrderRefResSchema } from './payment-request-purchase-order-ref.res.schema.js';
import { paymentRequestSupplierRefResSchema } from './payment-request-supplier-ref.res.schema.js';

export const paymentRequestResSchema = purchaseOrderAmountsResSchema.extend({
  id: z.string(),
  code: z.string(),
  purchaseOrders: z.array(paymentRequestPurchaseOrderRefResSchema),
  supplier: paymentRequestSupplierRefResSchema,
  purchaseOrderTotalAmount: z.coerce.number(),
  requestedAmount: z.coerce.number(),
  extraCost: z.coerce.number(),
  extraCostNote: z.string().nullable().optional(),
  dueDate: z.coerce.date(),
  status: z.enum(PaymentRequestStatus),
  items: z.array(paymentRequestItemResSchema),
  files: z.array(fileResSchema),
  note: z.string().nullable(),
  /** Số hóa đơn của NCC do người dùng nhập. */
  supplierInvoiceNo: z.string().nullable(),
  /** Đánh dấu yêu cầu thanh toán gấp (PH-133). */
  isUrgent: z.boolean(),
  /** Ghi chú của các đơn mua trong phiếu, đọc trực tiếp từ PO nên đổi theo khi PO sửa ghi chú. */
  purchaseOrderNote: z.string().nullable(),
  createdBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
  sentBy: userRefResSchema.nullable(),
  sentAt: z.coerce.date().nullable(),
  rejectedBy: userRefResSchema.nullable(),
  rejectedAt: z.coerce.date().nullable(),
  rejectionReason: z.string().nullable(),
  paidBy: userRefResSchema.nullable(),
  paidAt: z.coerce.date().nullable(),
  cancelledBy: userRefResSchema.nullable(),
  cancelledAt: z.coerce.date().nullable(),
  cancellationReason: z.string().nullable(),
});

export type PaymentRequestRes = z.infer<typeof paymentRequestResSchema>;
