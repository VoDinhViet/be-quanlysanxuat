import {
  IqcDisposition,
  IqcResult,
  QualityInspectionStatus,
} from '../../../database/schemas/index.js';
import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import {
  EnumFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class GetIqcsReqDto extends PageOptionsDto {
  @UUIDFieldOptional({ description: 'Filter theo NCC' })
  readonly supplierId?: string;

  @UUIDFieldOptional({ description: 'Filter theo khách hàng gửi trả' })
  readonly customerId?: string;

  @EnumFieldOptional(() => IqcResult)
  readonly result?: IqcResult;

  @EnumFieldOptional(() => IqcDisposition)
  readonly disposition?: IqcDisposition;

  @EnumFieldOptional(() => QualityInspectionStatus)
  readonly status?: QualityInspectionStatus;
}
