import { StringField } from '../../../decorators/field.decorators.js';

export class RejectQuotationReqDto {
  @StringField({ maxLength: 1000, description: 'Lý do từ chối' })
  readonly reason!: string;
}
