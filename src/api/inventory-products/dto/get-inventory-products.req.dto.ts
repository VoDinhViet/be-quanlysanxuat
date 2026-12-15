import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import { StockStatus } from '../../inventory/inventory.constant.js';
import {
  DateFieldOptional,
  EnumFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class GetInventoryProductsReqDto extends PageOptionsDto {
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
