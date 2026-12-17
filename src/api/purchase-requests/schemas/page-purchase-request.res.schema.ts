import { z } from 'zod';

import { PurchaseRequestStatus } from '../../../database/schemas/index.js';
import { departmentResSchema } from '../../departments/schemas/department.res.schema.js';
import { productionJobRefResSchema } from '../../production-jobs/schemas/production-job-ref.res.schema.js';
import { productionOrderRefResSchema } from '../../production-orders/schemas/production-order-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';

export const pagePurchaseRequestResSchema = z.object({
  id: z.string(),
  code: z.string(),
  neededDate: z.coerce.date(),
  status: z.enum(PurchaseRequestStatus),
  createdAt: z.coerce.date(),
  archivedAt: z.coerce.date().nullable(),
  department: departmentResSchema,
  requesterBy: userRefResSchema.nullable(),
  senderBy: userRefResSchema.nullable(),
  sentAt: z.coerce.date().nullable(),
  approverBy: userRefResSchema.nullable(),
  approvedAt: z.coerce.date().nullable(),
  rejecterBy: userRefResSchema.nullable(),
  rejectedAt: z.coerce.date().nullable(),
  rejectionReason: z.string().nullable(),
  note: z.string().nullable(),
  productionOrder: productionOrderRefResSchema.nullable(),
  productionJob: productionJobRefResSchema.nullable(),
});

export type PagePurchaseRequestRes = z.infer<
  typeof pagePurchaseRequestResSchema
>;
