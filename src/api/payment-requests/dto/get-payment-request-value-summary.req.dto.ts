import { DateRangeReqDto } from '../../../common/summary/summary.dto.js';
import { PaymentRequestStatus } from '../../../database/schemas/index.js';
import { EnumFieldOptional } from '../../../decorators/field.decorators.js';

export class GetPaymentRequestValueSummaryReqDto extends DateRangeReqDto {
  @EnumFieldOptional(() => PaymentRequestStatus, {
    description:
      'Chỉ tính yêu cầu ở trạng thái này, bỏ trống thì trả mọi trạng thái',
  })
  readonly status?: PaymentRequestStatus;
}
