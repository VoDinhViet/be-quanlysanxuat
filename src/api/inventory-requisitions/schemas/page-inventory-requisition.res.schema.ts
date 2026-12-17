import { z } from 'zod';

import {
  InventoryRequisitionStatus,
  InventoryRequisitionType,
} from '../../../database/schemas/index.js';
import { departmentResSchema } from '../../departments/schemas/department.res.schema.js';
import { productionJobOperationResSchema } from '../../production-jobs/schemas/production-job-operation.res.schema.js';
import { productionJobRefResSchema } from '../../production-jobs/schemas/production-job-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';
import { requisitionProductionOrderResSchema } from './requisition-production-order.res.schema.js';

export const pageInventoryRequisitionResSchema = z.object({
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
  creatorBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
});

export type PageInventoryRequisitionRes = z.infer<
  typeof pageInventoryRequisitionResSchema
>;
