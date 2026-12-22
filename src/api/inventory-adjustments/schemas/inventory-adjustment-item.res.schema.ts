import { z } from 'zod';

import { StockQualityStatus } from '../../../database/schemas/index.js';

import { itemRefResSchema } from '../../items/schemas/item-ref.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';

export const inventoryAdjustmentItemResSchema = z.object({
  id: z.string(),
  item: itemRefResSchema,
  unit: unitRefResSchema,
  qualityStatus: z.enum(StockQualityStatus),
  quantity: z.coerce.number(),
  note: z.string().nullable(),
});

export type InventoryAdjustmentItemRes = z.infer<
  typeof inventoryAdjustmentItemResSchema
>;
