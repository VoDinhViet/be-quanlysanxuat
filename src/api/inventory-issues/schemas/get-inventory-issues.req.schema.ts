import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import {
  InventoryDocumentStatus,
  InventoryIssueType,
} from '../../../database/schemas/index.js';

export const getInventoryIssuesReqSchema = pageOptionsSchema.extend({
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

export type GetInventoryIssuesReq = z.infer<typeof getInventoryIssuesReqSchema>;
