import { Exclude, Expose } from 'class-transformer';

import {
  EnumField,
  StringField,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { BlockingDocumentType } from '../types/purchase-request-archive.type.js';

@Exclude()
export class PurchaseRequestBlockingDocumentResDto {
  @Expose()
  @EnumField(() => BlockingDocumentType)
  type!: BlockingDocumentType;

  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Mã báo giá hoặc đơn đặt hàng NCC' })
  code!: string;
}
