import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import {
  IqcResult,
  OqcDisposition,
  QualityInspectionStatus,
} from '../../../database/schemas/index.js';

export const getOqcsReqSchema = pageOptionsSchema.extend({
  productionJobId: z.uuid().optional().describe('Filter theo Job (LSX)'),
  productionJobOperationId: z
    .uuid()
    .optional()
    .describe('Filter theo công đoạn'),
  itemId: z.uuid().optional().describe('Filter theo vật tư (thành phẩm)'),
  result: z.enum(IqcResult).optional(),
  status: z.enum(QualityInspectionStatus).optional(),
  disposition: z.enum(OqcDisposition).optional(),
  startDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: inspectionDate >= startDate'),
  endDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: inspectionDate <= endDate'),
});

export type GetOqcsReq = z.infer<typeof getOqcsReqSchema>;
