import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto';
import { OrderStatus } from '../../../database/schemas';
import {
  DateFieldOptional,
  EnumFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators';

export class GetOrdersReqDto extends PageOptionsDto {
  @UUIDFieldOptional({ description: 'Filter by customer id' })
  readonly customerId?: string;

  @UUIDFieldOptional({ description: 'Filter by sales staff (users) id' })
  readonly assignedUserId?: string;

  @EnumFieldOptional(() => OrderStatus)
  readonly status?: OrderStatus;

  @DateFieldOptional({ description: 'Filter: dueDate >= startDate' })
  readonly startDate?: Date;

  @DateFieldOptional({ description: 'Filter: dueDate <= endDate' })
  readonly endDate?: Date;
}
