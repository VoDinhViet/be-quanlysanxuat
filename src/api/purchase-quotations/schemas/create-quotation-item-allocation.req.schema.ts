import { z } from 'zod';

export const createQuotationItemAllocationReqSchema = z.object({
  purchaseRequestItemId: z
    .uuid()
    .describe(
      'Id dòng đề xuất mua hàng (purchase_request_items) được gộp vào vật tư này',
    ),
  quantity: z
    .number()
    .positive()
    .describe('SL báo giá phân bổ cho dòng đề xuất này'),
  quantityAdjustmentReason: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .describe('Lý do khi SL phân bổ khác SL đề xuất gốc của dòng này'),
});
