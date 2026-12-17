import { z } from 'zod';

import {
  ISO_DATE_PATTERN,
  SUMMARY_MAX_LIMIT,
} from '../../../common/summary/summary.constant.js';
import { DEFAULT_ORDER_RANKING_LIMIT } from '../orders-summary.constant.js';

export const orderTotalRangeReqSchema = z.object({
  startDate: z
    .string()
    .trim()
    .regex(ISO_DATE_PATTERN, 'startDate phải có dạng YYYY-MM-DD')
    .optional()
    .describe('Từ ngày (YYYY-MM-DD), gồm cả ngày này'),
  endDate: z
    .string()
    .trim()
    .regex(ISO_DATE_PATTERN, 'endDate phải có dạng YYYY-MM-DD')
    .optional()
    .describe('Đến ngày (YYYY-MM-DD), gồm cả ngày này'),
  minTotal: z.coerce
    .number()
    .min(0)
    .optional()
    .describe(
      'Chỉ giữ tổng giá trị (quy VND) từ mức này trở lên (>=): của từng đơn, hoặc của từng khách trong kỳ khi groupBy=partner (kể cả metric=count)',
    ),
  maxTotal: z.coerce
    .number()
    .min(0)
    .optional()
    .describe(
      'Chỉ giữ tổng giá trị (quy VND) dưới mức này (<): của từng đơn, hoặc của từng khách trong kỳ khi groupBy=partner (kể cả metric=count)',
    ),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(SUMMARY_MAX_LIMIT)
    .optional()
    .describe(
      `Số dòng tối đa (1-${SUMMARY_MAX_LIMIT}), mặc định ${DEFAULT_ORDER_RANKING_LIMIT}`,
    ),
});
