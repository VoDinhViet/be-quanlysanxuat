import {
  EnumFieldOptional,
  NumberFieldOptional,
} from '../../../decorators/field.decorators.js';
import { ToArrayFromCsv } from '../../../decorators/transform.decorators.js';
import { OrderStatus } from '../../../database/schemas/index.js';
import { LimitReqDto } from '../../../common/summary/summary.dto.js';
import { MAX_DUE_WITHIN_DAYS } from '../orders-summary.constant.js';

export class GetOverdueOrdersReqDto extends LimitReqDto {
  @ToArrayFromCsv()
  @EnumFieldOptional(() => OrderStatus, {
    each: true,
    description:
      'Trạng thái coi là chưa xong, mặc định IN_PROGRESS và AWAITING_PRODUCTION',
  })
  readonly statuses?: OrderStatus[];

  @NumberFieldOptional({
    int: true,
    min: 0,
    max: MAX_DUE_WITHIN_DAYS,
    description:
      '0 là đã trễ hạn; N > 0 gồm cả đơn đến hạn trong N ngày tới. Mặc định 0',
  })
  readonly dueWithinDays?: number;
}
