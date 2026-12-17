import { z } from 'zod';

import {
  InventoryDocumentStatus,
  InventoryIssueType,
} from '../../../database/schemas/index.js';
import { departmentResSchema } from '../../departments/schemas/department.res.schema.js';
import { fileResSchema } from '../../files/schemas/file.res.schema.js';
import { outboundOrderBusinessPartnerRefResSchema } from '../../outbound-orders/schemas/outbound-order-business-partner-ref.res.schema.js';
import { inventoryRequisitionRefResSchema } from '../../inventory-requisitions/schemas/inventory-requisition-ref.res.schema.js';
import { productionJobRefResSchema } from '../../production-jobs/schemas/production-job-ref.res.schema.js';
import { productionOrderRefResSchema } from '../../production-orders/schemas/production-order-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';
import { inventoryIssueItemResSchema } from './inventory-issue-item.res.schema.js';

export const inventoryIssueResSchema = z.object({
  id: z.string(),
  code: z.string(),
  issueType: z.enum(InventoryIssueType),
  status: z.enum(InventoryDocumentStatus),
  issueDate: z.coerce.date(),
  requisition: inventoryRequisitionRefResSchema.nullable(),
  outboundOrder: outboundOrderBusinessPartnerRefResSchema.nullable(),
  productionOrder: productionOrderRefResSchema.nullable(),
  productionJob: productionJobRefResSchema.nullable(),
  department: departmentResSchema.nullable(),
  requesterBy: userRefResSchema.nullable(),
  note: z.string().nullable(),
  items: z.array(inventoryIssueItemResSchema),
  posterBy: userRefResSchema.nullable(),
  postedAt: z.coerce.date().nullable(),
  postNote: z.string().nullable(),
  files: z.array(fileResSchema),
  creatorBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type InventoryIssueRes = z.infer<typeof inventoryIssueResSchema>;
