import { z } from 'zod';

import {
  DEFAULT_CURRENT_PAGE,
  DEFAULT_PAGE_LIMIT,
  MAX_PAGE_LIMIT,
  OrderBy,
} from '../../constants/app.constant.js';

/** Phân trang của mọi danh sách; route cần thêm bộ lọc thì `pageOptionsSchema.extend({...})`. */
export const pageOptionsSchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_LIMIT)
    .default(DEFAULT_PAGE_LIMIT),
  page: z.coerce.number().int().min(1).default(DEFAULT_CURRENT_PAGE),
  q: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      'Từ khoá tìm kiếm; trường nào được khớp tuỳ danh sách (thường là mã và tên)',
    ),
  order: z
    .enum(OrderBy)
    .default(OrderBy.ASC)
    .describe('Chiều sắp xếp; cột được sắp tuỳ danh sách'),
});

export type PageOptions = z.infer<typeof pageOptionsSchema>;

export function getOffset({
  page,
  limit,
}: Pick<PageOptions, 'page' | 'limit'>): number {
  return (page - 1) * limit;
}
