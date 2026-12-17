import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import { StockStatus } from '../../inventory/inventory.constant.js';

export const getInventoryProductsReqSchema = pageOptionsSchema.extend({
  itemId: z.uuid().optional().describe('Filter theo đúng 1 item'),
  status: z.enum(StockStatus).optional(),
  asOfDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Xem tồn tại thời điểm 23:59 ngày này; bỏ trống = tồn hiện tại'),
});

export type GetInventoryProductsReq = z.infer<
  typeof getInventoryProductsReqSchema
>;
