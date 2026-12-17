import { z } from 'zod';

import {
  SUMMARY_DEFAULT_LIMIT,
  SUMMARY_MAX_LIMIT,
} from '../../../common/summary/summary.constant.js';

export enum StockRankingOrder {
  HIGHEST = 'highest',
  LOWEST = 'lowest',
}

export const getStockRankingReqSchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(SUMMARY_MAX_LIMIT)
    .optional()
    .describe(
      `Số dòng tối đa (1-${SUMMARY_MAX_LIMIT}), mặc định ${SUMMARY_DEFAULT_LIMIT}`,
    ),
  order: z
    .enum(StockRankingOrder)
    .optional()
    .describe('Mặc định highest (tồn nhiều nhất trước)'),
  inStockOnly: z
    .stringbool()
    .optional()
    .describe(
      'Chỉ vật tư còn hàng, mặc định false; order=lowest luôn chỉ lấy vật tư còn hàng',
    ),
  belowMinStock: z
    .stringbool()
    .optional()
    .describe(
      'Chỉ vật tư có tồn tối thiểu và đang tồn dưới mức đó (kể cả hết hàng)',
    ),
});

export type GetStockRankingReq = z.infer<typeof getStockRankingReqSchema>;
