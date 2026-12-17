import { z } from 'zod';

import { createQuotationItemAllocationReqSchema } from './create-quotation-item-allocation.req.schema.js';
import { createQuotationItemSupplierReqSchema } from './create-quotation-item-supplier.req.schema.js';

export const createQuotationItemReqSchema = z.object({
  itemId: z
    .uuid()
    .describe(
      'Id vật tư (items) — mọi dòng ĐXMH cùng vật tư này gộp vào một dòng báo giá',
    ),
  allocations: z
    .array(createQuotationItemAllocationReqSchema)
    .describe(
      'Phân bổ SL báo giá về các dòng ĐXMH nguồn — tối thiểu 1 phân bổ; SL báo giá của vật tư là tổng các phân bổ',
    ),
  suppliers: z
    .array(createQuotationItemSupplierReqSchema)
    .describe('Danh sách NCC được hỏi giá cho vật tư này'),
});

export type CreateQuotationItemReq = z.infer<
  typeof createQuotationItemReqSchema
>;
