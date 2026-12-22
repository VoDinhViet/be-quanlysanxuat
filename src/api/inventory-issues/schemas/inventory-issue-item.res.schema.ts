import { z } from 'zod';

import { StockQualityStatus } from '../../../database/schemas/index.js';
import { itemRefResSchema } from '../../items/schemas/item-ref.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';

export const inventoryIssueItemResSchema = z.object({
  id: z.string(),
  item: itemRefResSchema,
  unit: unitRefResSchema,
  quantity: z.coerce.number(),
  qualityStatus: z.enum(StockQualityStatus),
  orderItemId: z.string().nullable(),
  note: z.string().nullable(),
});

export type InventoryIssueItemRes = z.infer<typeof inventoryIssueItemResSchema>;
