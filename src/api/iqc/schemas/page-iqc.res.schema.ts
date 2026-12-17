import { z } from 'zod';

import {
  IqcDisposition,
  IqcResult,
  QualityInspectionStatus,
} from '../../../database/schemas/index.js';
import { businessPartnerRefResSchema } from '../../business-partners/schemas/business-partner-ref.res.schema.js';
import { inventoryReceiptRefResSchema } from '../../inventory-receipts/schemas/inventory-receipt-ref.res.schema.js';
import { itemUnitRefResSchema } from '../../items/schemas/item-unit-ref.res.schema.js';
import { productionJobOperationRefResSchema } from '../../production-jobs/schemas/production-job-operation-ref.res.schema.js';
import { productionJobRefResSchema } from '../../production-jobs/schemas/production-job-ref.res.schema.js';
import { purchaseOrderRefResSchema } from '../../purchase-orders/schemas/purchase-order-ref.res.schema.js';
import { supplierRefResSchema } from '../../suppliers/schemas/supplier-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';

export const pageIqcResSchema = z.object({
  id: z.string(),
  code: z.string(),
  inventoryReceipt: inventoryReceiptRefResSchema.nullable(),
  purchaseOrder: purchaseOrderRefResSchema.nullable(),
  productionJob: productionJobRefResSchema.nullable(),
  productionJobOperation: productionJobOperationRefResSchema.nullable(),
  supplier: supplierRefResSchema.nullable(),
  partner: businessPartnerRefResSchema.nullable(),
  itemCode: z.string(),
  itemName: z.string(),
  item: itemUnitRefResSchema.nullable(),
  quantity: z.coerce.number(),
  inspectionDate: z.coerce.date(),
  result: z.enum(IqcResult).nullable(),
  disposition: z.enum(IqcDisposition).nullable(),
  status: z.enum(QualityInspectionStatus),
  reason: z.string().nullable(),
  note: z.string().nullable(),
  creatorBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type PageIqcRes = z.infer<typeof pageIqcResSchema>;
