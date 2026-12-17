import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import { PurchaseQuotationStatus } from '../../../database/schemas/index.js';

export const getQuotationsReqSchema = pageOptionsSchema.extend({
  supplierId: z.uuid().optional().describe('Filter theo NCC'),
  status: z.enum(PurchaseQuotationStatus).optional(),
  purchaseRequestId: z
    .uuid()
    .optional()
    .describe('Filter theo đề xuất mua hàng có dòng trong báo giá'),
  createdBy: z.uuid().optional().describe('Filter theo người tạo RFQ'),
  supplyKeyword: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Tìm theo tên hoặc mã vật tư trong dòng báo giá'),
  startDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: createdAt >= startDate'),
  endDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: createdAt <= endDate'),
});

export type GetQuotationsReq = z.infer<typeof getQuotationsReqSchema>;
