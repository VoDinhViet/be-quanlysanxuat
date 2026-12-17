import { StringField } from '../../../decorators/field.decorators.js';

export class RejectPaymentRequestReqDto {
  @StringField({
    maxLength: 1000,
    trim: true,
    description: 'Lý do từ chối thanh toán',
  })
  readonly reason!: string;
}
