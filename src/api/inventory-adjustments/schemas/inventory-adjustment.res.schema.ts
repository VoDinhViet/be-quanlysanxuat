import { z } from 'zod';

import {
  InventoryAdjustmentReason,
  InventoryAdjustmentType,
  InventoryDocumentStatus,
} from '../../../database/schemas/index.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';
import { inventoryAdjustmentItemResSchema } from './inventory-adjustment-item.res.schema.js';

export const inventoryAdjustmentResSchema = z.object({
  id: z.string(),
  code: z.string(),
  adjustmentType: z.enum(InventoryAdjustmentType),
  reason: z.enum(InventoryAdjustmentReason),
  status: z.enum(InventoryDocumentStatus),
  adjustmentDate: z.coerce.date(),
  note: z.string().nullable(),
  items: z.array(inventoryAdjustmentItemResSchema),
  posterBy: userRefResSchema.nullable(),
  postedAt: z.coerce.date().nullable(),
  creatorBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type InventoryAdjustmentRes = z.infer<
  typeof inventoryAdjustmentResSchema
>;
