import { z } from 'zod';

import { PartnerStatus } from '../../../database/schemas/index.js';

export const getBusinessPartnerStatusStatsReqSchema = z.object({
  status: z
    .enum(PartnerStatus)
    .optional()
    .describe(
      'Chỉ đếm khách hàng ở trạng thái này; bỏ trống thì gộp theo trạng thái',
    ),
});

export type GetBusinessPartnerStatusStatsReq = z.infer<
  typeof getBusinessPartnerStatusStatsReqSchema
>;
