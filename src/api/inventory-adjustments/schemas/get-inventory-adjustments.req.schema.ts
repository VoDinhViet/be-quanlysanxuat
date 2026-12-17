import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import {
  InventoryAdjustmentReason,
  InventoryAdjustmentType,
  InventoryDocumentStatus,
} from '../../../database/schemas/index.js';

export const getInventoryAdjustmentsReqSchema = pageOptionsSchema.extend({
  adjustmentType: z.enum(InventoryAdjustmentType).optional(),
  reason: z.enum(InventoryAdjustmentReason).optional(),
  status: z.enum(InventoryDocumentStatus).optional(),
  startDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: adjustmentDate >= startDate'),
  endDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: adjustmentDate <= endDate'),
});

export type GetInventoryAdjustmentsReq = z.infer<
  typeof getInventoryAdjustmentsReqSchema
>;
