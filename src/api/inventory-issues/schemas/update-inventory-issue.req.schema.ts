import { z } from 'zod';

import { InventoryIssueType } from '../../../database/schemas/index.js';
import { inventoryIssueItemReqSchema } from './inventory-issue-item.req.schema.js';

export const updateInventoryIssueReqSchema = z.object({
  issueType: z.enum(InventoryIssueType).optional(),
  issueDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional(),
  productionOrderId: z.uuid().optional(),
  productionJobId: z.uuid().optional(),
  departmentId: z.uuid().optional(),
  requestedBy: z.uuid().optional(),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
  items: z.array(inventoryIssueItemReqSchema).min(1),
});

export type UpdateInventoryIssueReq = z.infer<
  typeof updateInventoryIssueReqSchema
>;
