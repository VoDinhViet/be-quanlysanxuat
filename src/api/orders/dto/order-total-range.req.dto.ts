import {
  DateRangeReqDto,
  LimitField,
} from '../../../common/summary/summary.dto.js';
import { NumberFieldOptional } from '../../../decorators/field.decorators.js';
import { DEFAULT_ORDER_RANKING_LIMIT } from '../orders-summary.constant.js';

export class OrderTotalRangeReqDto extends DateRangeReqDto {
  @NumberFieldOptional({
    min: 0,
    description:
      'Chỉ giữ tổng giá trị (quy VND) từ mức này trở lên (>=): của từng đơn, hoặc của từng khách trong kỳ khi groupBy=customer (kể cả metric=count)',
  })
  readonly minTotal?: number;

  @NumberFieldOptional({
    min: 0,
    description:
      'Chỉ giữ tổng giá trị (quy VND) dưới mức này (<): của từng đơn, hoặc của từng khách trong kỳ khi groupBy=customer (kể cả metric=count)',
  })
  readonly maxTotal?: number;

  @LimitField(DEFAULT_ORDER_RANKING_LIMIT)
  readonly limit?: number;
}
