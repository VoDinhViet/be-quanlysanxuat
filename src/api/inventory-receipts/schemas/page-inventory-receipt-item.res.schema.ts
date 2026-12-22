import { z } from 'zod';

import { StockQualityStatus } from '../../../database/schemas/index.js';
import { itemImageRefResSchema } from '../../items/schemas/item-image-ref.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';

export const pageInventoryReceiptItemResSchema = z.object({
  id: z.string(),
  item: itemImageRefResSchema,
  unit: unitRefResSchema,
  quantity: z.coerce.number(),
  qualityStatus: z.enum(StockQualityStatus),
  unitPrice: z.coerce.number().nullable(),
  note: z.string().nullable(),
});

export type PageInventoryReceiptItemRes = z.infer<
  typeof pageInventoryReceiptItemResSchema
>;
