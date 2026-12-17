import { z } from 'zod';

import {
  InventoryRequisitionStatus,
  InventoryRequisitionType,
} from '../../../database/schemas/index.js';
import { departmentResSchema } from '../../departments/schemas/department.res.schema.js';
import { inventoryIssueRefResSchema } from '../../inventory-issues/schemas/inventory-issue-ref.res.schema.js';
import { productionJobOperationResSchema } from '../../production-jobs/schemas/production-job-operation.res.schema.js';
import { productionJobRefResSchema } from '../../production-jobs/schemas/production-job-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';
import { inventoryRequisitionItemResSchema } from './inventory-requisition-item.res.schema.js';
import { requisitionProductionOrderResSchema } from './requisition-production-order.res.schema.js';

export const inventoryRequisitionResSchema = z.object({
  id: z.string(),
  code: z.string(),
  requisitionDate: z.coerce.date(),
  type: z.enum(InventoryRequisitionType),
  status: z.enum(InventoryRequisitionStatus),
  department: departmentResSchema.nullable(),
  productionOrder: requisitionProductionOrderResSchema.nullable(),
  productionJob: productionJobRefResSchema.nullable(),
  productionJobOperation: productionJobOperationResSchema
    .pick({ id: true, code: true, name: true, sortOrder: true })
    .nullable(),
  reason: z.string().nullable(),
  note: z.string().nullable(),
  inventoryIssue: inventoryIssueRefResSchema.nullable(),
  creatorBy: userRefResSchema.nullable(),
  senderBy: userRefResSchema.nullable(),
  sentAt: z.coerce.date().nullable(),
  approverBy: userRefResSchema.nullable(),
  approvedAt: z.coerce.date().nullable(),
  rejecterBy: userRefResSchema.nullable(),
  rejectedAt: z.coerce.date().nullable(),
  rejectionReason: z.string().nullable(),
  issuerBy: userRefResSchema.nullable(),
  issuedAt: z.coerce.date().nullable(),
  items: z.array(inventoryRequisitionItemResSchema),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type InventoryRequisitionRes = z.infer<
  typeof inventoryRequisitionResSchema
>;
