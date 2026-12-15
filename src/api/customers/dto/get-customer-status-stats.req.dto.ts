import { EnumFieldOptional } from '../../../decorators/field.decorators.js';
import { CustomerStatus } from '../../../database/schemas/index.js';

export class GetCustomerStatusStatsReqDto {
  @EnumFieldOptional(() => CustomerStatus, {
    description:
      'Chỉ đếm khách hàng ở trạng thái này; bỏ trống thì gộp theo trạng thái',
  })
  readonly status?: CustomerStatus;
}
