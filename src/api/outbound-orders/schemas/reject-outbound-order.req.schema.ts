import { StringField } from '../../../decorators/field.decorators.js';

export class RejectOutboundOrderReqDto {
  @StringField({ maxLength: 1000, description: 'Lý do từ chối' })
  readonly reason!: string;
}
