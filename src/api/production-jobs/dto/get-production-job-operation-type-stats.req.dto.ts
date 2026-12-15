import { OperationType } from '../../../database/schemas/index.js';
import { EnumFieldOptional } from '../../../decorators/field.decorators.js';

export class GetProductionJobOperationTypeStatsReqDto {
  @EnumFieldOptional(() => OperationType, {
    description:
      'Chỉ loại công đoạn này, OUTSOURCE là gia công ngoài; bỏ trống thì gộp theo loại',
  })
  readonly type?: OperationType;
}
