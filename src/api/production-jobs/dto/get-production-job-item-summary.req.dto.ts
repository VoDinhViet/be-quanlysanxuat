import { DateRangeLimitReqDto } from '../../../common/summary/summary.dto.js';
import { ProductionJobStatus } from '../../../database/schemas/index.js';
import { EnumFieldOptional } from '../../../decorators/field.decorators.js';

export class GetProductionJobItemSummaryReqDto extends DateRangeLimitReqDto {
  @EnumFieldOptional(() => ProductionJobStatus, {
    description: 'Chỉ JOB ở trạng thái này, mặc định COMPLETED',
  })
  readonly status?: ProductionJobStatus;
}
