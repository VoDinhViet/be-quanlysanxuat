import { z } from 'zod';

import {
  IqcDisposition,
  IqcResult,
  QualityInspectionStatus,
} from '../../../database/schemas/index.js';

export const exportIqcReqSchema = z.object({
  q: z.string().trim().min(1).optional(),
  supplierId: z.uuid().optional().describe('Filter theo NCC'),
  partnerId: z.uuid().optional().describe('Filter theo khách hàng gửi trả'),
  result: z.enum(IqcResult).optional(),
  disposition: z.enum(IqcDisposition).optional(),
  status: z.enum(QualityInspectionStatus).optional(),
});

export type ExportIqcReq = z.infer<typeof exportIqcReqSchema>;
