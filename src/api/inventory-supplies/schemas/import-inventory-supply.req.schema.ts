import { z } from 'zod';

import { importInventorySupplyRowReqSchema } from './import-inventory-supply-row.req.schema.js';

export const importInventorySupplyReqSchema = z.object({
  rows: z.array(importInventorySupplyRowReqSchema).min(1),
  adjustmentDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .describe('Ngày chứng từ của phiếu điều chỉnh'),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
});

export type ImportInventorySupplyReq = z.infer<
  typeof importInventorySupplyReqSchema
>;
