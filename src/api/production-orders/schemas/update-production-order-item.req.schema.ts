import { z } from 'zod';

import { MAX_DOCUMENT_QUANTITY } from '../../../constants/app.constant.js';

export const updateProductionOrderItemReqSchema = z
  .object({
    orderItemId: z
      .uuid()
      .describe('order_items.id — phải là một dòng của chính LSX này'),
    quantity: z
      .number()
      .min(0)
      .max(MAX_DOCUMENT_QUANTITY)
      .describe('Số lượng sản xuất (Đề xuất SX) — nhập tay'),
    ngPercent: z
      .number()
      .min(0)
      .max(100)
      .optional()
      .describe('NG chấp nhận theo % SL, cộng vào vật tư mua của Job'),
    ngQuantity: z
      .number()
      .min(0)
      .max(MAX_DOCUMENT_QUANTITY)
      .optional()
      .describe('NG chấp nhận theo SL cố định, thay cho `ngPercent`'),
  })
  .refine(
    (item) => item.ngPercent === undefined || item.ngQuantity === undefined,
    {
      message: 'Chỉ nhập NG theo % hoặc theo số lượng, không nhập cả hai',
      path: ['ngQuantity'],
    },
  )
  .refine(
    (item) => item.ngQuantity === undefined || item.ngQuantity <= item.quantity,
    {
      message: 'NG chấp nhận không vượt số lượng sản xuất',
      path: ['ngQuantity'],
    },
  );

export type UpdateProductionOrderItemReq = z.infer<
  typeof updateProductionOrderItemReqSchema
>;
