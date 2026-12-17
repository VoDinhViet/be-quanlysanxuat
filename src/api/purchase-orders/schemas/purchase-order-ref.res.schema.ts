import { z } from 'zod';

import { purchaseOrderResSchema } from './purchase-order.res.schema.js';

export const purchaseOrderRefResSchema = purchaseOrderResSchema.pick({
  id: true,
  code: true,
});

export type PurchaseOrderRefRes = z.infer<typeof purchaseOrderRefResSchema>;
