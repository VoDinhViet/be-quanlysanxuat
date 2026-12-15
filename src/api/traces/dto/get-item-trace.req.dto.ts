import { StringField } from '../../../decorators/field.decorators.js';
import { TRACE_CODE_FIELD_OPTIONS } from '../traces.constant.js';

export class GetItemTraceReqDto {
  @StringField({
    ...TRACE_CODE_FIELD_OPTIONS,
    description: 'Mã vật tư hoặc sản phẩm',
  })
  readonly itemCode!: string;
}
