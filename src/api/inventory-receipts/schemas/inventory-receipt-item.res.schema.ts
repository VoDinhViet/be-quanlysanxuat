import { z } from 'zod';

import {
  Currency,
  StockQualityStatus,
} from '../../../database/schemas/index.js';
import { itemImageRefResSchema } from '../../items/schemas/item-image-ref.res.schema.js';
import { purchaseOrderRefResSchema } from '../../purchase-orders/schemas/purchase-order-ref.res.schema.js';
import { purchaseOrderItemRefResSchema } from '../../purchase-orders/schemas/purchase-order-item-ref.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';

export const inventoryReceiptItemResSchema = z.object({
  id: z.string(),
  item: itemImageRefResSchema,
  unit: unitRefResSchema,
  quantity: z.coerce.number(),
  qualityStatus: z.enum(StockQualityStatus),
  unitPrice: z.coerce.number().nullable(),
  currency: z.enum(Currency).nullable(),
  quotationUnit: z.string().nullable(),
  quotationQuantity: z.coerce.number().nullable(),
  orderedQuotationQuantity: z.coerce.number().nullable(),
  note: z.string().nullable(),
  purchaseOrderItem: purchaseOrderItemRefResSchema.nullable(),
  purchaseOrder: purchaseOrderRefResSchema.nullable(),
  onHand: z.coerce.number(),
  bomDemand: z.coerce.number(),
  available: z.coerce.number(),
  fromStock: z.coerce.number(),
  returnedQuantity: z.coerce.number().optional(),
  actualQuantity: z.coerce.number().optional(),
  unbilledQuantity: z.coerce.number().nullable().optional(),
  correctionRange: z.object({ min: z.number(), max: z.number() }).optional(),
  isPaymentLocked: z.boolean().optional(),
  corrections: z
    .array(
      z.object({
        id: z.string(),
        quantityDelta: z.coerce.number(),
        quotationQuantityDelta: z.coerce.number().nullable(),
        reason: z.string(),
        createdAt: z.coerce.date(),
        createdByName: z.string().nullable(),
      }),
    )
    .optional(),
});

export type InventoryReceiptItemRes = z.infer<
  typeof inventoryReceiptItemResSchema
>;
