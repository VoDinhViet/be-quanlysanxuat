import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import { InventoryRequisitionType } from '../../../database/schemas/index.js';

export const getHeldRequisitionsReqSchema = pageOptionsSchema.extend({
  departmentId: z.uuid().optional().describe('Filter theo bộ phận lãnh'),
  type: z
    .enum(InventoryRequisitionType)
    .optional()
    .describe(
      'Filter theo loại phiếu: PRODUCTION (sản xuất) hoặc OTHER (khác)',
    ),
});

export type GetHeldRequisitionsReq = z.infer<
  typeof getHeldRequisitionsReqSchema
>;
