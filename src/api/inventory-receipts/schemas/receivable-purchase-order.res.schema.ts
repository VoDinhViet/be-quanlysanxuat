import { z } from 'zod';

import { FileKind, UploadType } from '../../../database/schemas/index.js';
import { itemBaseResSchema } from '../../items/schemas/item.res.schema.js';
import { pagePurchaseOrderResSchema } from '../../purchase-orders/schemas/page-purchase-order.res.schema.js';
import { purchaseOrderItemResSchema } from '../../purchase-orders/schemas/purchase-order-item.res.schema.js';
import { purchaseOrderResSchema } from '../../purchase-orders/schemas/purchase-order.res.schema.js';
import { purchaseRequestItemRefResSchema } from '../../purchase-requests/schemas/purchase-request-item-ref.res.schema.js';

export const pageReceivablePurchaseOrderResSchema =
  pagePurchaseOrderResSchema.pick({
    id: true,
    code: true,
    supplier: true,
    orderDate: true,
    expectedDate: true,
    progress: true,
  });

export type PageReceivablePurchaseOrderRes = z.infer<
  typeof pageReceivablePurchaseOrderResSchema
>;

const receivableItemImageResSchema = z.object({
  id: z.string(),
  url: z.string(),
  thumbnailUrl: z.string().nullable(),
  originalName: z.string(),
  mimetype: z.string(),
  size: z.number(),
  type: z.enum(UploadType),
  kind: z.enum(FileKind),
  createdAt: z.date(),
});

const receivableItemResSchema = itemBaseResSchema
  .pick({ id: true, code: true, revision: true, name: true, unit: true })
  .extend({ image: receivableItemImageResSchema.nullable() });

const receivablePurchaseOrderItemResSchema = purchaseOrderItemResSchema
  .pick({
    id: true,
    quantity: true,
    receivedQuantity: true,
    onHand: true,
    quotationUnit: true,
    quotationQuantity: true,
  })
  .extend({
    purchaseRequestItem: purchaseRequestItemRefResSchema
      .pick({ id: true, note: true })
      .extend({ item: receivableItemResSchema }),
  });

export const receivablePurchaseOrderResSchema = purchaseOrderResSchema
  .pick({
    id: true,
    code: true,
    supplier: true,
    orderDate: true,
    expectedDate: true,
    progress: true,
    closedAt: true,
  })
  .extend({ items: z.array(receivablePurchaseOrderItemResSchema) });

export type ReceivablePurchaseOrderRes = z.infer<
  typeof receivablePurchaseOrderResSchema
>;
