import type { z } from 'zod';

import { purchaseOrderItemResSchema } from './purchase-order-item.res.schema.js';

export const purchaseOrderItemRefResSchema = purchaseOrderItemResSchema.pick({
  id: true,
  quantity: true,
  vatPercent: true,
});

export type PurchaseOrderItemRefRes = z.infer<
  typeof purchaseOrderItemRefResSchema
>;
