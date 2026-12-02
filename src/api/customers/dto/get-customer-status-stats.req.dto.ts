import { EnumFieldOptional } from '../../../decorators/field.decorators';
import { CustomerStatus } from '../../../database/schemas';

export class GetCustomerStatusStatsReqDto {
  @EnumFieldOptional(() => CustomerStatus, {
    description:
      'Chỉ đếm khách hàng ở trạng thái này; bỏ trống thì gộp theo trạng thái',
  })
  readonly status?: CustomerStatus;
}
