import { ProductionOrderStatus } from '../../../database/schemas/index.js';
import {
  DateFieldOptional,
  EnumFieldOptional,
  StringFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class ExportProductionOrdersReqDto {
  @StringFieldOptional()
  readonly q?: string;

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
