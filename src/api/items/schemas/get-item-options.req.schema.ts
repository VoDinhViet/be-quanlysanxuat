import { z } from 'zod';

import { ItemType } from '../../../database/schemas/index.js';

/** Không phân trang — luôn trả cả danh sách cho dropdown, giới hạn 100. Chỉ trả item `ACTIVE`;
 * `type` để tách use case theo FG (đơn hàng) / SUPPLY (vật tư node BOM). */
export const getItemOptionsReqSchema = z.object({
  q: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Search on code or name (accent-insensitive)'),
  type: z.enum(ItemType).optional(),
});

export type GetItemOptionsReq = z.infer<typeof getItemOptionsReqSchema>;
