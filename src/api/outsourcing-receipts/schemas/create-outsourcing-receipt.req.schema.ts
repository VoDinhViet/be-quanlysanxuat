import { z } from 'zod';

import { outsourcingReceiptItemReqSchema } from './outsourcing-receipt-item.req.schema.js';

export const createOutsourcingReceiptReqSchema = z.object({
  supplierId: z
    .uuid()
    .describe('NCC — mọi dòng OS-OUT được chọn phải cùng NCC này (E187)'),
  receiptDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .describe('Ngày nhận'),
  requiresIqc: z
    .boolean()
    .optional()
    .describe('Yêu cầu QC — sinh IQC lúc tạo nếu true (1 phiếu/dòng)'),
  note: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .nullable()
    .optional()
    .describe('Ghi chú'),
  items: z.array(outsourcingReceiptItemReqSchema),
});

export type CreateOutsourcingReceiptReq = z.infer<
  typeof createOutsourcingReceiptReqSchema
>;
