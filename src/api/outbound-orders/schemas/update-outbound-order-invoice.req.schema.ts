import { z } from 'zod';

export const updateOutboundOrderInvoiceReqSchema = z.object({
  invoiceNo: z.string().trim().min(1).max(100).describe('Số hóa đơn'),
  invoiceDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .describe('Ngày xuất hóa đơn'),
});

export type UpdateOutboundOrderInvoiceReq = z.infer<
  typeof updateOutboundOrderInvoiceReqSchema
>;
