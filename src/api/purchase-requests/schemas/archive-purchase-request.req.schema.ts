import { StringField } from '../../../decorators/field.decorators.js';

export class ArchivePurchaseRequestReqDto {
  @StringField({
    maxLength: 500,
    description:
      'Lý do lưu trữ; ghi luôn làm lý do "Không mua" của các dòng chưa xong',
  })
  readonly reason!: string;
}
