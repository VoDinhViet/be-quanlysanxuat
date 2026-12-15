import { Transform } from 'class-transformer';
import { ArrayMinSize, IsArray } from 'class-validator';
import { OrderStatus } from '../../../database/schemas/index.js';
import {
  DateFieldOptional,
  EnumFieldOptional,
  StringFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class ExportOrdersSummaryPdfReqDto {
  @Transform(({ value }: { value: unknown }) => {
    if (typeof value === 'string') {
      return value
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean);
    }
    if (Array.isArray(value)) {
      return value.map((id) => String(id).trim()).filter(Boolean);
    }
    return value;
  })
  @IsArray({ message: 'Danh sách đơn hàng không hợp lệ.' })
  @ArrayMinSize(1, {
    message: 'Vui lòng chọn ít nhất một đơn hàng để xuất.',
  })
  @UUIDFieldOptional({
    each: true,
    description:
      'Danh sách ID đơn hàng cần xuất; bỏ trống thì xuất mọi đơn khớp bộ lọc bên dưới',
  })
  readonly orderIds?: string[];

  @StringFieldOptional({
    description:
      'Bộ lọc như danh sách đơn hàng: mã đơn, PO khách, khách hàng, sản phẩm',
  })
  readonly q?: string;

  @UUIDFieldOptional({ description: 'Bộ lọc: khách hàng' })
  readonly customerId?: string;

  @UUIDFieldOptional({ description: 'Bộ lọc: nhân viên kinh doanh (users)' })
  readonly assignedUserId?: string;

  @EnumFieldOptional(() => OrderStatus)
  readonly status?: OrderStatus;

  @DateFieldOptional({ description: 'Bộ lọc: dueDate >= startDate' })
  readonly startDate?: Date;

  @DateFieldOptional({ description: 'Bộ lọc: dueDate <= endDate' })
  readonly endDate?: Date;
}
