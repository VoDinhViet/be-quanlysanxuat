import { z } from 'zod';

import {
  InventoryAdjustmentReason,
  InventoryAdjustmentType,
  InventoryDocumentStatus,
} from '../../../database/schemas/index.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';
import { inventoryAdjustmentItemResSchema } from './inventory-adjustment-item.res.schema.js';

export const pageInventoryAdjustmentResSchema = z.object({
  id: z.string(),
  code: z.string(),
  adjustmentType: z.enum(InventoryAdjustmentType),
  reason: z.enum(InventoryAdjustmentReason),
  status: z.enum(InventoryDocumentStatus),
  adjustmentDate: z.coerce.date(),
  note: z.string().nullable(),
  items: z.array(inventoryAdjustmentItemResSchema),
  creatorBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
});

export type PageInventoryAdjustmentRes = z.infer<
  typeof pageInventoryAdjustmentResSchema
>;
