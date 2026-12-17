import { z } from 'zod';

import { createPurchaseRequestItemReqSchema } from './create-purchase-request-item.req.schema.js';

export const createPurchaseRequestReqSchema = z.object({
  neededDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .describe('Ngày cần vật tư'),
  departmentId: z
    .uuid()
    .describe(
      'Bộ phận đề xuất — không suy từ người gọi, cho phép lập hộ bộ phận khác',
    ),
  note: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .describe('Lý do đề xuất mua hàng — bắt buộc khi lập tay'),
  items: z
    .array(createPurchaseRequestItemReqSchema)
    .describe('Dòng vật tư — tối thiểu 1 dòng, không trùng itemId'),
});

export type CreatePurchaseRequestReq = z.infer<
  typeof createPurchaseRequestReqSchema
>;
