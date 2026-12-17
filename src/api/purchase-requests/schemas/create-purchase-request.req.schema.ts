import {
  ClassField,
  DateField,
  StringField,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { CreatePurchaseRequestItemReqDto } from './create-purchase-request-item.req.dto.js';

export class CreatePurchaseRequestReqDto {
  @DateField({ description: 'Ngày cần vật tư' })
  readonly neededDate!: Date;

  @UUIDField({
    description:
      'Bộ phận đề xuất — không suy từ người gọi, cho phép lập hộ bộ phận khác',
  })
  readonly departmentId!: string;

  @StringField({
    trim: true,
    maxLength: 1000,
    description: 'Lý do đề xuất mua hàng — bắt buộc khi lập tay',
  })
  readonly note!: string;

  @ClassField(() => CreatePurchaseRequestItemReqDto, {
    each: true,
    description: 'Dòng vật tư — tối thiểu 1 dòng, không trùng itemId',
  })
  readonly items!: CreatePurchaseRequestItemReqDto[];
}
