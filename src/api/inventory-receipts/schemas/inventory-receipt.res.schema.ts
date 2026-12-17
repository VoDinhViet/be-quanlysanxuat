import { z } from 'zod';

import {
  InventoryDocumentStatus,
  InventoryReceiptAssetType,
  InventoryReceiptType,
  ReceiptStockKind,
} from '../../../database/schemas/index.js';
import { businessPartnerRefResSchema } from '../../business-partners/schemas/business-partner-ref.res.schema.js';
import { fileResSchema } from '../../files/schemas/file.res.schema.js';
import { productionJobRefResSchema } from '../../production-jobs/schemas/production-job-ref.res.schema.js';
import { productionOrderRefResSchema } from '../../production-orders/schemas/production-order-ref.res.schema.js';
import { purchaseOrderRefResSchema } from '../../purchase-orders/schemas/purchase-order-ref.res.schema.js';
import { purchaseRequestRefResSchema } from '../../purchase-requests/schemas/purchase-request-ref.res.schema.js';
import { supplierRefResSchema } from '../../suppliers/schemas/supplier-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';
import { inventoryReceiptItemResSchema } from './inventory-receipt-item.res.schema.js';

export const inventoryReceiptResSchema = z.object({
  id: z.string(),
  code: z.string(),
  receiptType: z.enum(InventoryReceiptType),
  stockKind: z.enum(ReceiptStockKind),
  assetType: z.enum(InventoryReceiptAssetType),
  status: z.enum(InventoryDocumentStatus),
  requiresIqc: z.boolean(),
  receiptDate: z.coerce.date(),
  supplier: supplierRefResSchema.nullable(),
  partner: businessPartnerRefResSchema.nullable(),
  purchaseRequest: purchaseRequestRefResSchema.nullable(),
  productionOrder: productionOrderRefResSchema.nullable(),
  productionJob: productionJobRefResSchema.nullable(),
  purchaseOrders: z.array(purchaseOrderRefResSchema),
  note: z.string().nullable(),
  files: z.array(fileResSchema),
  reason: z.string().nullable(),
  items: z.array(inventoryReceiptItemResSchema),
  confirmerBy: userRefResSchema.nullable(),
  confirmedAt: z.coerce.date().nullable(),
  posterBy: userRefResSchema.nullable(),
  postedAt: z.coerce.date().nullable(),
  creatorBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type InventoryReceiptRes = z.infer<typeof inventoryReceiptResSchema>;
