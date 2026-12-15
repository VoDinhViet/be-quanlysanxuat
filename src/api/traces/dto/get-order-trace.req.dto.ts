import { StringField } from '../../../decorators/field.decorators.js';
import { TRACE_CODE_FIELD_OPTIONS } from '../traces.constant.js';

export class GetOrderTraceReqDto {
  @StringField({
    ...TRACE_CODE_FIELD_OPTIONS,
    description: 'Mã đơn bán (SO) cần truy vết',
  })
  readonly orderCode!: string;
}
