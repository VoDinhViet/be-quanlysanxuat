import { z } from 'zod';

import { InventoryRequisitionType } from '../../../database/schemas/index.js';
import { createInventoryRequisitionItemReqSchema } from './create-inventory-requisition-item.req.schema.js';

export const updateInventoryRequisitionReqSchema = z.object({
  requisitionDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Thời điểm lãnh (ISO, UTC)'),
  type: z.enum(InventoryRequisitionType).optional(),
  departmentId: z.uuid().optional(),
  productionOrderId: z.uuid().optional(),
  productionJobId: z.uuid().optional(),
  productionJobOperationId: z
    .uuid()
    .nullable()
    .optional()
    .describe('null là lãnh cho cả Job; bỏ key thì giữ nguyên'),
  reason: z.string().trim().min(1).max(500).optional(),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
  items: z
    .array(createInventoryRequisitionItemReqSchema)
    .min(1)
    .describe(
      'Dòng vật tư — replace-all, phải gửi lại toàn bộ; kho của phiếu không sửa được',
    ),
});

export type UpdateInventoryRequisitionReq = z.infer<
  typeof updateInventoryRequisitionReqSchema
>;
