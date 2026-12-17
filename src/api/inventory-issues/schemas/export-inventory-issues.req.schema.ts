import { z } from 'zod';

import {
  InventoryDocumentStatus,
  InventoryIssueType,
} from '../../../database/schemas/index.js';

export const exportInventoryIssuesReqSchema = z.object({
  q: z.string().trim().min(1).optional(),
  issueType: z.enum(InventoryIssueType).optional(),
  excludeIssueType: z
    .enum(InventoryIssueType)
    .optional()
    .describe(
      'Loại trừ một loại phiếu xuất (vd. SALES cho màn "Xuất kho vật tư")',
    ),
  status: z.enum(InventoryDocumentStatus).optional(),
  productionOrderId: z.uuid().optional(),
  productionJobId: z.uuid().optional(),
  departmentId: z.uuid().optional(),
  startDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: issueDate >= startDate'),
  endDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: issueDate <= endDate'),
});

export type ExportInventoryIssuesReq = z.infer<
  typeof exportInventoryIssuesReqSchema
>;
