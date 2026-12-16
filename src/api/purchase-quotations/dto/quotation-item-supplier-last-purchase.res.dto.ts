import { Exclude, Expose } from 'class-transformer';

import { Currency } from '../../../database/schemas/index.js';
import {
  DateField,
  EnumField,
  NumberField,
} from '../../../decorators/field.decorators.js';

@Exclude()
export class QuotationItemSupplierLastPurchaseResDto {
  @Expose()
  @NumberField({
    description: 'Đơn giá lần đặt mua gần nhất (đơn PO đã ORDERED)',
  })
  unitPrice!: number;

  @Expose()
  @EnumField(() => Currency, { description: 'Tiền tệ của đơn mua đó' })
  currency!: Currency;

  @Expose()
  @DateField({ description: 'Ngày đặt mua gần nhất' })
  orderDate!: Date;
}
