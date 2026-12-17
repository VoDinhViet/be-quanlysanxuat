import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';

export const getPendingOrderItemsReqSchema = pageOptionsSchema.extend({
  operationId: z
    .uuid()
    .optional()
    .describe('Filter theo công đoạn (danh mục sống)'),
});

export type GetPendingOrderItemsReq = z.infer<
  typeof getPendingOrderItemsReqSchema
>;
