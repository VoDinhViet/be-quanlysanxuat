import { z } from 'zod';

import { StockStatus } from '../../inventory/inventory.constant.js';

export const exportInventorySuppliesReqSchema = z.object({
  q: z.string().trim().min(1).optional(),
  supplierId: z.uuid().optional().describe('Filter theo NCC'),
  itemCategoryId: z.uuid().optional().describe('Filter theo nhóm vật tư'),
  status: z.enum(StockStatus).optional(),
  asOfDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Xem tồn tại thời điểm 23:59 ngày này; bỏ trống = tồn hiện tại'),
});

export type ExportInventorySuppliesReq = z.infer<
  typeof exportInventorySuppliesReqSchema
>;
