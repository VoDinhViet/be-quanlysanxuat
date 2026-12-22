import { z } from 'zod';

import { StockQualityStatus } from '../../../database/schemas/index.js';
import { inventoryIssueRefResSchema } from '../../inventory-issues/schemas/inventory-issue-ref.res.schema.js';
import { inventoryReceiptRefResSchema } from '../../inventory-receipts/schemas/inventory-receipt-ref.res.schema.js';
import { orderRefResSchema } from '../../orders/schemas/order-ref.res.schema.js';
import { outboundOrderRefResSchema } from '../../outbound-orders/schemas/outbound-order-ref.res.schema.js';
import { productionJobRefResSchema } from '../../production-jobs/schemas/production-job-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';

export const productLedgerEntryResSchema = z.object({
  id: z.string(),
  transactionDate: z.coerce.date(),
  createdAt: z.coerce.date(),
  quantity: z.coerce.number(),
  qualityStatus: z.enum(StockQualityStatus),
  balanceAfter: z.coerce.number(),
  inventoryReceipt: inventoryReceiptRefResSchema.nullable(),
  inventoryIssue: inventoryIssueRefResSchema.nullable(),
  productionJob: productionJobRefResSchema.nullable(),
  order: orderRefResSchema.nullable(),
  outboundOrder: outboundOrderRefResSchema.nullable(),
  note: z.string().nullable(),
  creatorBy: userRefResSchema.nullable(),
});

export type ProductLedgerEntryRes = z.infer<typeof productLedgerEntryResSchema>;
