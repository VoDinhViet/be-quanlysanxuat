import { z } from 'zod';

export const updatePaymentRequestInvoiceReqSchema = z.object({
  supplierInvoiceNo: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .nullable()
    .optional()
    .describe('Số hóa đơn của NCC; null hoặc rỗng để xoá'),
});

export type UpdatePaymentRequestInvoiceReq = z.infer<
  typeof updatePaymentRequestInvoiceReqSchema
>;
