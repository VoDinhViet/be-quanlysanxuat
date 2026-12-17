import { StringField } from '../../../decorators/field.decorators.js';

export class CompleteOrderReqDto {
  @StringField({
    minLength: 1,
    maxLength: 500,
    description: 'Lý do hoàn thành đơn khi chưa giao đủ số lượng đặt',
  })
  readonly reason!: string;
}
