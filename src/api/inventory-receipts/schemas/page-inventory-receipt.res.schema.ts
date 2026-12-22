import { z } from 'zod';

import {
  InventoryDocumentStatus,
  InventoryReceiptType,
  ReceiptStockKind,
  SuppliedByParty,
} from '../../../database/schemas/index.js';
import { ReceiptBillingStatus } from '../../payment-requests/payment-requests.billing.query.js';
import { businessPartnerRefResSchema } from '../../business-partners/schemas/business-partner-ref.res.schema.js';
import { productionJobRefResSchema } from '../../production-jobs/schemas/production-job-ref.res.schema.js';
import { productionOrderRefResSchema } from '../../production-orders/schemas/production-order-ref.res.schema.js';
import { purchaseOrderRefResSchema } from '../../purchase-orders/schemas/purchase-order-ref.res.schema.js';
import { purchaseRequestRefResSchema } from '../../purchase-requests/schemas/purchase-request-ref.res.schema.js';
import { supplierRefResSchema } from '../../suppliers/schemas/supplier-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';
import { pageInventoryReceiptItemResSchema } from './page-inventory-receipt-item.res.schema.js';

export const pageInventoryReceiptResSchema = z.object({
  id: z.string(),
  code: z.string(),
  receiptType: z.enum(InventoryReceiptType),
  stockKind: z.enum(ReceiptStockKind),
  suppliedBy: z.enum(SuppliedByParty),
  status: z.enum(InventoryDocumentStatus),
  requiresIqc: z.boolean(),
  receiptDate: z.coerce.date(),
  supplier: supplierRefResSchema.nullable(),
  partner: businessPartnerRefResSchema.nullable(),
  purchaseRequest: purchaseRequestRefResSchema.nullable(),
  productionOrder: productionOrderRefResSchema.nullable(),
  productionJob: productionJobRefResSchema.nullable(),
  purchaseOrders: z.array(purchaseOrderRefResSchema),
  // `null` khi phiếu không có dòng mua nào tính tiền (chưa ghi sổ, phiếu khác, đã trả hết).
  billingStatus: z.enum(ReceiptBillingStatus).nullable(),
  note: z.string().nullable(),
  reason: z.string().nullable(),
  poOrReason: z.string().nullable(),
  items: z.array(pageInventoryReceiptItemResSchema),
  posterBy: userRefResSchema.nullable(),
  postedAt: z.coerce.date().nullable(),
  creatorBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type PageInventoryReceiptRes = z.infer<
  typeof pageInventoryReceiptResSchema
>;
