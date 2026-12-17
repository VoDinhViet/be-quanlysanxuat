import { z } from 'zod';

import { inventoryReceiptItemReqSchema } from './inventory-receipt-item.req.schema.js';

export const updateFinishedGoodsReceiptReqSchema = z.object({
  receiptDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional(),
  reason: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .nullable()
    .optional()
    .describe('PO / Lý do nhập thành phẩm — không được để trống (E293)'),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
  items: z.array(inventoryReceiptItemReqSchema).min(1),
});

export type UpdateFinishedGoodsReceiptReq = z.infer<
  typeof updateFinishedGoodsReceiptReqSchema
>;
