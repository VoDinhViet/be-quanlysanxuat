import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import { ItemStatus, ItemType } from '../../../database/schemas/index.js';

export const getItemsReqSchema = pageOptionsSchema.extend({
  type: z
    .string()
    .transform((value) => value.split(','))
    .pipe(z.array(z.enum(ItemType)))
    .optional(),
  partnerId: z.uuid().optional().describe('Filter by business partner id'),
  supplierId: z.uuid().optional().describe('Filter by supplier id (SUPPLY)'),
  itemCategoryId: z
    .uuid()
    .optional()
    .describe('Filter by item category id (SUPPLY)'),
  status: z.enum(ItemStatus).optional(),
  withOnHand: z
    .stringbool()
    .optional()
    .describe(
      'Kèm tồn thực tế hiện tại (gộp mọi kho) của từng vật tư ở field onHand — mặc định không tính',
    ),
});

export type GetItemsReq = z.infer<typeof getItemsReqSchema>;
