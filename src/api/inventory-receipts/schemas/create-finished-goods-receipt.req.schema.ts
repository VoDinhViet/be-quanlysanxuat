import { z } from 'zod';

import { inventoryReceiptItemReqSchema } from './inventory-receipt-item.req.schema.js';

export const createFinishedGoodsReceiptReqSchema = z.object({
  receiptDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .describe('Ngày chứng từ'),
  reason: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .describe('PO / Lý do nhập thành phẩm (nhập từ khác)'),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
  items: z.array(inventoryReceiptItemReqSchema).min(1),
});

export type CreateFinishedGoodsReceiptReq = z.infer<
  typeof createFinishedGoodsReceiptReqSchema
>;
