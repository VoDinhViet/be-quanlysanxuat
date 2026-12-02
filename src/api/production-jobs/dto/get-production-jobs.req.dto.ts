import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto';
import { ProductionJobStatus } from '../../../database/schemas';
import {
  DateFieldOptional,
  EnumFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators';
import { ToArrayFromCsv } from '../../../decorators/transform.decorators';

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

  @UUIDFieldOptional({ description: 'Filter by customer id' })
  readonly customerId?: string;

  @DateFieldOptional({ description: 'Filter: order.dueDate >= startDate' })
  readonly startDate?: Date;

  @DateFieldOptional({ description: 'Filter: order.dueDate <= endDate' })
  readonly endDate?: Date;
}
