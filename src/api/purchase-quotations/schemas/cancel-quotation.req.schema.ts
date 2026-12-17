import { StringField } from '../../../decorators/field.decorators.js';

export class CancelQuotationReqDto {
  @StringField({ maxLength: 1000, description: 'Lý do huỷ' })
  readonly reason!: string;
}
