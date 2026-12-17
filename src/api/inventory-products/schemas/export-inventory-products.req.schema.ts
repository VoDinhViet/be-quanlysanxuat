import { z } from 'zod';

import { StockStatus } from '../../inventory/inventory.constant.js';

export const exportInventoryProductsReqSchema = z.object({
  q: z.string().trim().min(1).optional(),
  itemId: z.uuid().optional().describe('Filter theo đúng 1 item'),
  status: z.enum(StockStatus).optional(),
  asOfDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Xem tồn tại thời điểm 23:59 ngày này; bỏ trống = tồn hiện tại'),
});

export type ExportInventoryProductsReq = z.infer<
  typeof exportInventoryProductsReqSchema
>;
