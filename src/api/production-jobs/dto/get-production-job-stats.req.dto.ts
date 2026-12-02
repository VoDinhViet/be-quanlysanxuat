import { PickType } from '@nestjs/swagger';

import { GetProductionJobsReqDto } from './get-production-jobs.req.dto';

export class GetProductionJobStatsReqDto extends PickType(
  GetProductionJobsReqDto,
  ['q', 'orderId', 'itemId', 'customerId', 'startDate', 'endDate'] as const,
) {}
