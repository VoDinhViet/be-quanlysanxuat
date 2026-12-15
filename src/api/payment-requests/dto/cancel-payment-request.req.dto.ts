import { StringField } from '../../../decorators/field.decorators.js';

export class CancelPaymentRequestReqDto {
  @StringField({ maxLength: 1000, trim: true, description: 'Lý do huỷ' })
  readonly reason!: string;
}
