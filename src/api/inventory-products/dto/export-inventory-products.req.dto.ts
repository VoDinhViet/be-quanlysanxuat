import {
  DateFieldOptional,
  EnumFieldOptional,
  StringFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators';
import { StockStatus } from '../../inventory/inventory.constant';

export class ExportInventoryProductsReqDto {
  @StringFieldOptional()
  readonly q?: string;

  @UUIDFieldOptional({ description: 'Filter theo đúng 1 item' })
  readonly itemId?: string;

  @EnumFieldOptional(() => StockStatus)
  readonly status?: StockStatus;

  @DateFieldOptional({
    description:
      'Xem tồn tại thời điểm 23:59 ngày này; bỏ trống = tồn hiện tại',
  })
  readonly asOfDate?: Date;
}
