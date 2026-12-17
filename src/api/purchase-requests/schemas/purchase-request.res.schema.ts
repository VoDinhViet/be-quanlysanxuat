import { z } from 'zod';

import { PurchaseRequestStatus } from '../../../database/schemas/index.js';
import { departmentResSchema } from '../../departments/schemas/department.res.schema.js';
import { inventoryReceiptRefResSchema } from '../../inventory-receipts/schemas/inventory-receipt-ref.res.schema.js';
import { productionJobRefResSchema } from '../../production-jobs/schemas/production-job-ref.res.schema.js';
import { productionOrderRefResSchema } from '../../production-orders/schemas/production-order-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';
import { purchaseRequestBlockingDocumentResSchema } from './purchase-request-blocking-document.res.schema.js';
import { purchaseRequestItemResSchema } from './purchase-request-item.res.schema.js';

export const purchaseRequestResSchema = z.object({
  id: z.string(),
  code: z.string(),
  neededDate: z.coerce.date(),
  status: z.enum(PurchaseRequestStatus),
  note: z.string().nullable(),
  createdAt: z.coerce.date(),
  department: departmentResSchema,
  requesterBy: userRefResSchema.nullable(),
  senderBy: userRefResSchema.nullable(),
  sentAt: z.coerce.date().nullable(),
  approverBy: userRefResSchema.nullable(),
  approvedAt: z.coerce.date().nullable(),
  rejecterBy: userRefResSchema.nullable(),
  rejectedAt: z.coerce.date().nullable(),
  rejectionReason: z.string().nullable(),
  archivedAt: z.coerce.date().nullable(),
  archiverBy: userRefResSchema.nullable(),
  archiveReason: z.string().nullable(),
  canArchive: z.boolean(),
  archiveBlockedBy: z.array(purchaseRequestBlockingDocumentResSchema),
  productionOrder: productionOrderRefResSchema.nullable(),
  productionJob: productionJobRefResSchema.nullable(),
  items: z.array(purchaseRequestItemResSchema),
  receipts: z.array(inventoryReceiptRefResSchema),
});

export type PurchaseRequestRes = z.infer<typeof purchaseRequestResSchema>;
