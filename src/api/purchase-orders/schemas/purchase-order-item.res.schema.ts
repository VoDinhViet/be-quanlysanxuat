import { z } from 'zod';

import { purchaseRequestItemRefResSchema } from '../../purchase-requests/schemas/purchase-request-item-ref.res.schema.js';

export const purchaseOrderItemResSchema = z.object({
  id: z.string(),
  quantity: z.coerce.number(),
  receivedQuantity: z.coerce.number(),
  onHand: z.coerce.number(),
  quotationUnit: z.string().nullable(),
  quotationQuantity: z.coerce.number().nullable(),
  quantityAdjustmentReason: z.string().nullable(),
  unitPrice: z.coerce.number().nullable(),
  lineTotal: z.coerce.number(),
  vatPercent: z.coerce.number(),
  vatAmount: z.coerce.number(),
  amountWithVat: z.coerce.number(),
  earlyCloseAmount: z.coerce.number().nullable(),
  note: z.string().nullable(),
  neededDate: z.coerce.date(),
  purchaseRequestItem: purchaseRequestItemRefResSchema,
});

export type PurchaseOrderItemRes = z.infer<typeof purchaseOrderItemResSchema>;
