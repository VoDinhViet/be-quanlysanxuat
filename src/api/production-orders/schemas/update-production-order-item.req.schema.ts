import { z } from 'zod';

import { MAX_DOCUMENT_QUANTITY } from '../../../constants/app.constant.js';

export const updateProductionOrderItemReqSchema = z.object({
  orderItemId: z
    .uuid()
    .describe('order_items.id — phải là một dòng của chính LSX này'),
  quantity: z
    .number()
    .min(0)
    .max(MAX_DOCUMENT_QUANTITY)
    .describe('Số lượng sản xuất (Đề xuất SX) — nhập tay'),
});

export type UpdateProductionOrderItemReq = z.infer<
  typeof updateProductionOrderItemReqSchema
>;
