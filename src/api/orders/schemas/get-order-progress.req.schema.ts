import { z } from 'zod';

import {
  DOCUMENT_CODE_MAX_LENGTH,
  DOCUMENT_CODE_PATTERN,
  SUMMARY_DEFAULT_LIMIT,
  SUMMARY_MAX_LIMIT,
} from '../../../common/summary/summary.constant.js';
import { OrderStatus } from '../../../database/schemas/index.js';

export const getOrderProgressReqSchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(SUMMARY_MAX_LIMIT)
    .optional()
    .describe(
      `Số dòng tối đa (1-${SUMMARY_MAX_LIMIT}), mặc định ${SUMMARY_DEFAULT_LIMIT}`,
    ),
  orderCode: z
    .string()
    .trim()
    .min(1)
    .max(DOCUMENT_CODE_MAX_LENGTH)
    .regex(DOCUMENT_CODE_PATTERN, 'Mã đơn chỉ gồm chữ, số, . _ / -')
    .optional()
    .describe('Có mã đơn thì chỉ trả đơn đó, bất kể trạng thái'),
  status: z
    .enum(OrderStatus)
    .optional()
    .describe('Mặc định AWAITING_PRODUCTION và IN_PROGRESS'),
});

export type GetOrderProgressReq = z.infer<typeof getOrderProgressReqSchema>;
