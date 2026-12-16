import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import { OrderStatus } from '../../../database/schemas/index.js';
import {
  DateFieldOptional,
  EnumFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class GetOrdersReqDto extends PageOptionsDto {
  @UUIDFieldOptional({ description: 'Filter by business partner id' })
  readonly partnerId?: string;

  @UUIDFieldOptional({ description: 'Filter by sales staff (users) id' })
  readonly assignedUserId?: string;

  @EnumFieldOptional(() => OrderStatus)
  readonly status?: OrderStatus;

  @DateFieldOptional({ description: 'Filter: dueDate >= startDate' })
  readonly startDate?: Date;

  @DateFieldOptional({ description: 'Filter: dueDate <= endDate' })
  readonly endDate?: Date;
}
