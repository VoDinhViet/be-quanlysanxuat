import { z } from 'zod';

import { purchaseRequestResSchema } from './purchase-request.res.schema.js';

export const purchaseRequestRefResSchema = purchaseRequestResSchema.pick({
  id: true,
  code: true,
});

export type PurchaseRequestRefRes = z.infer<typeof purchaseRequestRefResSchema>;
