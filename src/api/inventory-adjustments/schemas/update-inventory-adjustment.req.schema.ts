import { z } from 'zod';

import {
  InventoryAdjustmentReason,
  InventoryAdjustmentType,
} from '../../../database/schemas/index.js';
import { inventoryAdjustmentItemReqSchema } from './inventory-adjustment-item.req.schema.js';

/** Chỉ hợp lệ khi phiếu còn `DRAFT` (`E098`). */
export const updateInventoryAdjustmentReqSchema = z.object({
  adjustmentType: z.enum(InventoryAdjustmentType).optional(),
  reason: z.enum(InventoryAdjustmentReason).optional(),
  adjustmentDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional(),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
  items: z.array(inventoryAdjustmentItemReqSchema).min(1),
});

export type UpdateInventoryAdjustmentReq = z.infer<
  typeof updateInventoryAdjustmentReqSchema
>;
