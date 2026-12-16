import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import { ProductionOrderStatus } from '../../../database/schemas/index.js';
import {
  DateFieldOptional,
  EnumFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class GetProductionOrdersReqDto extends PageOptionsDto {
  @EnumFieldOptional(() => ProductionOrderStatus, {
    description: 'PENDING (Chờ duyệt) | APPROVED (Đã duyệt)',
  })
  readonly status?: ProductionOrderStatus;

  @UUIDFieldOptional({ description: 'Filter by business partner id' })
  readonly partnerId?: string;

  @DateFieldOptional({ description: 'Filter: order.dueDate >= startDate' })
  readonly startDate?: Date;

  @DateFieldOptional({ description: 'Filter: order.dueDate <= endDate' })
  readonly endDate?: Date;
}
