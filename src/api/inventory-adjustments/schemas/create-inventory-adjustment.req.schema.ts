import { z } from 'zod';

import {
  InventoryAdjustmentReason,
  InventoryAdjustmentType,
} from '../../../database/schemas/index.js';
import { inventoryAdjustmentItemReqSchema } from './inventory-adjustment-item.req.schema.js';

export const createInventoryAdjustmentReqSchema = z.object({
  adjustmentType: z.enum(InventoryAdjustmentType),
  reason: z.enum(InventoryAdjustmentReason),
  adjustmentDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .describe('Ngày chứng từ'),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
  items: z.array(inventoryAdjustmentItemReqSchema).min(1),
});

export type CreateInventoryAdjustmentReq = z.infer<
  typeof createInventoryAdjustmentReqSchema
>;
