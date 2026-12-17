import { z } from 'zod';

import { orderItemRefResSchema } from '../../orders/schemas/order-item-ref.res.schema.js';

export const purchaseRequestItemResSchema = z
  .object({
    id: z.string(),
    item: orderItemRefResSchema,
    quantity: z.coerce.number(),
    onHand: z.coerce.number(),
    bomDemand: z.coerce.number(),
    available: z.coerce.number(),
    fromStock: z.coerce.number(),
    note: z.string().nullable(),
    cancelledAt: z.coerce.date().nullable(),
  })
  // `requiresPurchase` suy ra từ `cancelledAt`: true là mua hàng, false là đã đánh dấu không mua.
  .transform((item) => ({ ...item, requiresPurchase: !item.cancelledAt }));

export type PurchaseRequestItemRes = z.infer<
  typeof purchaseRequestItemResSchema
>;
