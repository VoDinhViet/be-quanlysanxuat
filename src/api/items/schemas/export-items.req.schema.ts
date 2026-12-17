import { z } from 'zod';

import { ItemStatus, ItemType } from '../../../database/schemas/index.js';

export const exportItemsReqSchema = z.object({
  q: z.string().trim().min(1).optional(),
  type: z
    .string()
    .transform((value) => value.split(','))
    .pipe(z.array(z.enum(ItemType)))
    .optional()
    .describe('Filter by item type, CSV: `FG` (Sản phẩm) or `SUPPLY` (Vật tư)'),
  partnerId: z.uuid().optional().describe('Filter by business partner id'),
  supplierId: z.uuid().optional().describe('Filter by supplier id (SUPPLY)'),
  itemCategoryId: z
    .uuid()
    .optional()
    .describe('Filter by item category id (SUPPLY)'),
  status: z.enum(ItemStatus).optional(),
});

export type ExportItemsReq = z.infer<typeof exportItemsReqSchema>;
