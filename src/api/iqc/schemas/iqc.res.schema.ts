import { z } from 'zod';

import {
  IqcDisposition,
  IqcResult,
  QualityInspectionStatus,
} from '../../../database/schemas/index.js';
import { businessPartnerRefResSchema } from '../../business-partners/schemas/business-partner-ref.res.schema.js';
import { inventoryReceiptRefResSchema } from '../../inventory-receipts/schemas/inventory-receipt-ref.res.schema.js';
import { itemUnitRefResSchema } from '../../items/schemas/item-unit-ref.res.schema.js';
import { outsourcingReceiptRefResSchema } from '../../outsourcing-receipts/schemas/outsourcing-receipt-ref.res.schema.js';
import { productionJobOperationRefResSchema } from '../../production-jobs/schemas/production-job-operation-ref.res.schema.js';
import { productionJobRefResSchema } from '../../production-jobs/schemas/production-job-ref.res.schema.js';
import { purchaseOrderRefResSchema } from '../../purchase-orders/schemas/purchase-order-ref.res.schema.js';
import { supplierReturnRefResSchema } from '../../supplier-returns/schemas/supplier-return-ref.res.schema.js';
import { supplierRefResSchema } from '../../suppliers/schemas/supplier-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';
import { qcFileResSchema } from './qc-file.res.schema.js';

export const iqcResSchema = z.object({
  id: z.string(),
  code: z.string(),
  inventoryReceipt: inventoryReceiptRefResSchema.nullable(),
  outsourcingReceipt: outsourcingReceiptRefResSchema.nullable(),
  productionJob: productionJobRefResSchema.nullable(),
  productionJobOperation: productionJobOperationRefResSchema.nullable(),
  purchaseOrder: purchaseOrderRefResSchema.nullable(),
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
  resultNote: z.string().nullable(),
  dispositionNote: z.string().nullable(),
  sortOkQty: z.coerce.number().nullable(),
  sortNgQty: z.coerce.number().nullable(),
  qcEvidence: z.array(qcFileResSchema),
  dispositionEvidence: z.array(qcFileResSchema),
  supplierReturn: supplierReturnRefResSchema.nullable(),
  confirmerBy: userRefResSchema.nullable(),
  confirmedAt: z.coerce.date().nullable(),
  resolverBy: userRefResSchema.nullable(),
  resolvedAt: z.coerce.date().nullable(),
  creatorBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type IqcRes = z.infer<typeof iqcResSchema>;
