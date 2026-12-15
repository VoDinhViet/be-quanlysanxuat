import { StringField } from '../../../decorators/field.decorators.js';
import { TRACE_SUPPLIER_KEYWORD_MAX_LENGTH } from '../traces.constant.js';

export class GetSupplierTraceReqDto {
  @StringField({
    maxLength: TRACE_SUPPLIER_KEYWORD_MAX_LENGTH,
    description: 'Mã hoặc một phần tên nhà cung cấp',
  })
  readonly supplier!: string;
}
