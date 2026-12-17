import { z } from 'zod';

import { MAX_DOCUMENT_QUANTITY } from '../../../constants/app.constant.js';
import { OrderItemStatus } from '../../../database/schemas/index.js';

export const orderItemReqSchema = z.object({
  itemId: z.uuid().describe('Item id (FG)'),
  quantity: z
    .number()
    .positive()
    .max(MAX_DOCUMENT_QUANTITY)
    .describe('Số lượng'),
  unitPrice: z.number().min(0).optional().describe('Đơn giá; defaults to 0'),
  discountPercent: z
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe('Chiết khấu (%) trên dòng; defaults to 0'),
  note: z.string().trim().min(1).max(500).nullable().optional(),
  status: z
    .enum(OrderItemStatus)
    .optional()
    .describe('Trạng thái dòng; defaults to NORMAL'),
  sortOrder: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe('STT — sibling order for drag-and-drop; defaults to 0'),
});

export type OrderItemReq = z.infer<typeof orderItemReqSchema>;
