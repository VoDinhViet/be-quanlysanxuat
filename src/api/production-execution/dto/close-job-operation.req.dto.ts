import { StringField } from '../../../decorators/field.decorators.js';

export class CloseJobOperationReqDto {
  @StringField({
    minLength: 1,
    maxLength: 500,
    description: 'Lý do đóng công đoạn khi SL đạt chưa đủ kế hoạch',
  })
  readonly reason!: string;
}
