import { PickType } from '@nestjs/swagger';

import { GetProductionJobsReqDto } from './get-production-jobs.req.dto.js';

export class GetProductionJobStatsReqDto extends PickType(
  GetProductionJobsReqDto,
  ['q', 'orderId', 'itemId', 'partnerId', 'startDate', 'endDate'] as const,
) {}
