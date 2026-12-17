import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import {
  IqcDisposition,
  IqcResult,
  QualityInspectionStatus,
} from '../../../database/schemas/index.js';

export const getIqcsReqSchema = pageOptionsSchema.extend({
  supplierId: z.uuid().optional().describe('Filter theo NCC'),
  partnerId: z.uuid().optional().describe('Filter theo khách hàng gửi trả'),
  result: z.enum(IqcResult).optional(),
  disposition: z.enum(IqcDisposition).optional(),
  status: z.enum(QualityInspectionStatus).optional(),
});

export type GetIqcsReq = z.infer<typeof getIqcsReqSchema>;
