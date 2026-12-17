import { z } from 'zod';

import { InventoryRequisitionType } from '../../../database/schemas/index.js';
import { createInventoryRequisitionItemReqSchema } from './create-inventory-requisition-item.req.schema.js';

export const createInventoryRequisitionReqSchema = z.object({
  requisitionDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .describe('Thời điểm lãnh (ISO, UTC)'),
  type: z.enum(InventoryRequisitionType),
  departmentId: z.uuid().optional().describe('Bộ phận lãnh'),
  productionOrderId: z.uuid().optional().describe('LSX liên quan (tuỳ chọn)'),
  productionJobId: z
    .uuid()
    .optional()
    .describe('Job liên quan — bắt buộc khi type = PRODUCTION'),
  productionJobOperationId: z
    .uuid()
    .nullable()
    .optional()
    .describe(
      'Công đoạn của Job được lãnh cho (E374 nếu không thuộc Job); bỏ trống là cả Job',
    ),
  reason: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .describe('Lý do lãnh — chỉ dùng khi type = OTHER'),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
  items: z
    .array(createInventoryRequisitionItemReqSchema)
    .min(1)
    .describe(
      'Dòng vật tư — tối thiểu 1 dòng, không trùng itemId, luôn SUPPLY',
    ),
});

export type CreateInventoryRequisitionReq = z.infer<
  typeof createInventoryRequisitionReqSchema
>;
