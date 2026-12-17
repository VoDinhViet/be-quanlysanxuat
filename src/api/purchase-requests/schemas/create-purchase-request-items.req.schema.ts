import { z } from 'zod';

import { createPurchaseRequestItemReqSchema } from './create-purchase-request-item.req.schema.js';

export const createPurchaseRequestItemsReqSchema = z.object({
  items: z
    .array(createPurchaseRequestItemReqSchema)
    .describe(
      'Dòng vật tư thêm vào — tối thiểu 1 dòng, không trùng itemId, không trùng dòng đã có trong phiếu',
    ),
});

export type CreatePurchaseRequestItemsReq = z.infer<
  typeof createPurchaseRequestItemsReqSchema
>;
