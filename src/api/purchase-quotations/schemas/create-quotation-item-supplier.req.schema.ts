import { z } from 'zod';

import { Currency } from '../../../database/schemas/index.js';

export const createQuotationItemSupplierReqSchema = z.object({
  supplierId: z.uuid().describe('NCC được hỏi giá cho vật tư này'),
  unitPrice: z
    .number()
    .min(0)
    .optional()
    .describe('Đơn giá NCC báo — điền ngay nếu đã biết'),
  currency: z
    .enum(Currency)
    .optional()
    .describe('Tiền tệ NCC báo giá, mặc định VND'),
  quotationUnit: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .optional()
    .describe(
      'Đơn vị báo giá (ĐVBG) khi NCC báo khác đơn vị chính; đi cùng quotationQuantity',
    ),
  quotationQuantity: z
    .number()
    .min(0)
    .optional()
    .describe('SL báo giá theo ĐVBG; thành tiền = đơn giá × SL báo giá'),
  leadTimeDays: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe('Thời gian giao hàng (ngày)'),
  note: z.string().trim().min(1).max(500).optional(),
  fileIds: z
    .array(z.uuid())
    .optional()
    .describe('File ids (from POST /files?type=QUOTATION_SUPPLIER_EVIDENCE)'),
});

export type CreateQuotationItemSupplierReq = z.infer<
  typeof createQuotationItemSupplierReqSchema
>;
