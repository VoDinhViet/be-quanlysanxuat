import { z } from 'zod';

import { purchaseRequestRefResSchema } from '../../purchase-requests/schemas/purchase-request-ref.res.schema.js';

export const quotationAllocationPurchaseRequestItemResSchema = z.object({
  id: z.string(),
  quantity: z.coerce.number(),
  note: z.string().nullable(),
});

export type QuotationAllocationPurchaseRequestItemRes = z.infer<
  typeof quotationAllocationPurchaseRequestItemResSchema
>;

export const quotationItemAllocationResSchema = z.object({
  id: z.string(),
  quantity: z.coerce.number(),
  quantityAdjustmentReason: z.string().nullable(),
  purchaseRequest: purchaseRequestRefResSchema,
  purchaseRequestItem: quotationAllocationPurchaseRequestItemResSchema,
});

export type QuotationItemAllocationRes = z.infer<
  typeof quotationItemAllocationResSchema
>;
