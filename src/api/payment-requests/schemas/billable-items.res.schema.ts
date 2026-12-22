import { z } from 'zod';

import { Currency } from '../../../database/schemas/index.js';

export const billableLineResSchema = z.object({
  inventoryReceiptItemId: z.string(),
  inventoryReceiptId: z.string(),
  receiptCode: z.string(),
  postedAt: z.coerce.date().nullable(),
  purchaseOrderId: z.string(),
  purchaseOrderCode: z.string(),
  currency: z.enum(Currency),
  supplyCode: z.string(),
  supplyName: z.string(),
  unit: z.string(),
  quotationUnit: z.string().nullable(),
  receivedQuantity: z.coerce.number(),
  // Âm là khoản phải trừ (hàng trả NCC sau khi đã đề nghị); luôn được đưa vào YCTT.
  unbilledQuantity: z.coerce.number(),
  unitPrice: z.coerce.number(),
  vatPercent: z.coerce.number(),
  // Tiền của đúng `unbilledQuantity`.
  subtotal: z.coerce.number(),
  vatAmount: z.coerce.number(),
  amount: z.coerce.number(),
});

export const billableOrderResSchema = z.object({
  id: z.string(),
  code: z.string(),
  // Chi phí khác và tạm ứng còn chưa đưa vào YCTT nào.
  otherCost: z.coerce.number(),
  advancePaymentAmount: z.coerce.number(),
});

export const billableItemsResSchema = z.object({
  lines: z.array(billableLineResSchema),
  purchaseOrders: z.array(billableOrderResSchema),
});

export type BillableItemsRes = z.infer<typeof billableItemsResSchema>;
