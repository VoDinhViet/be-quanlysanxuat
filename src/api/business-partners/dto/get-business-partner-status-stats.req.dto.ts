import { EnumFieldOptional } from '../../../decorators/field.decorators.js';
import { PartnerStatus } from '../../../database/schemas/index.js';

export class GetBusinessPartnerStatusStatsReqDto {
  @EnumFieldOptional(() => PartnerStatus, {
    description:
      'Chỉ đếm khách hàng ở trạng thái này; bỏ trống thì gộp theo trạng thái',
  })
  readonly status?: PartnerStatus;
}
