import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import { ProductionJobStatus } from '../../../database/schemas/index.js';
import {
  DateFieldOptional,
  EnumFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';
import { ToArrayFromCsv } from '../../../decorators/transform.decorators.js';

export class GetProductionJobsReqDto extends PageOptionsDto {
  @UUIDFieldOptional({ description: 'Filter by source order id' })
  readonly orderId?: string;

  @EnumFieldOptional(() => ProductionJobStatus)
  readonly status?: ProductionJobStatus;

  @ToArrayFromCsv()
  @EnumFieldOptional(() => ProductionJobStatus, { each: true })
  readonly statuses?: ProductionJobStatus[];

  @UUIDFieldOptional({ description: 'Filter by item id' })
  readonly itemId?: string;

  @UUIDFieldOptional({ description: 'Filter by business partner id' })
  readonly partnerId?: string;

  @DateFieldOptional({ description: 'Filter: order.dueDate >= startDate' })
  readonly startDate?: Date;

  @DateFieldOptional({ description: 'Filter: order.dueDate <= endDate' })
  readonly endDate?: Date;
}
