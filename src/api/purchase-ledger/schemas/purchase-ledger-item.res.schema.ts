import { z } from 'zod';

import { PurchaseLedgerStatus } from '../purchase-ledger.constant.js';
import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';
import { itemRefResSchema } from '../../items/schemas/item-ref.res.schema.js';
import { productionOrderRefResSchema } from '../../production-orders/schemas/production-order-ref.res.schema.js';
import { purchaseRequestRefResSchema } from '../../purchase-requests/schemas/purchase-request-ref.res.schema.js';
import { supplierRefResSchema } from '../../suppliers/schemas/supplier-ref.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';

export const purchaseLedgerItemBaseResSchema = z.object({
  id: z.string(),
  purchaseRequest: purchaseRequestRefResSchema,
  item: itemRefResSchema,
  imageFile: optionalFileResSchema,
  unit: unitRefResSchema,
  productionOrder: productionOrderRefResSchema.nullable(),
  note: z.string().nullable(),
  buyerPoNo: z.string().nullable(),
  requestNote: z.string().nullable(),
  supplier: supplierRefResSchema.nullable(),
  quantity: z.coerce.number(),
  quotedQuantity: z.coerce.number(),
  orderedQuantity: z.coerce.number(),
  receivedQuantity: z.coerce.number(),
  createdAt: z.coerce.date(),
  neededDate: z.coerce.date(),
  status: z.enum(PurchaseLedgerStatus),
});

export const purchaseLedgerItemResSchema =
  purchaseLedgerItemBaseResSchema.transform(renameFileRelation('image'));

export type PurchaseLedgerItemRes = z.infer<typeof purchaseLedgerItemResSchema>;
