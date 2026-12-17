import { z } from 'zod';

import { InventoryIssueType } from '../../../database/schemas/index.js';
import { inventoryIssueItemReqSchema } from './inventory-issue-item.req.schema.js';

export const createInventoryIssueReqSchema = z.object({
  issueType: z.enum(InventoryIssueType),
  issueDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .describe('Ngày chứng từ'),
  productionOrderId: z.uuid().optional().describe('LSX liên quan (tuỳ chọn)'),
  productionJobId: z
    .uuid()
    .optional()
    .describe('Job liên quan (issueType=PRODUCTION)'),
  departmentId: z.uuid().optional().describe('Bộ phận yêu cầu xuất'),
  requestedBy: z.uuid().optional().describe('Người yêu cầu xuất'),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
  items: z.array(inventoryIssueItemReqSchema).min(1),
});

export type CreateInventoryIssueReq = z.infer<
  typeof createInventoryIssueReqSchema
>;
