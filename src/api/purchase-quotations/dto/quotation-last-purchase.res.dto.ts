import { Exclude, Expose } from 'class-transformer';

import { Currency } from '../../../database/schemas/index.js';
import {
  ClassField,
  DateField,
  EnumField,
  NumberField,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { SupplierRefResDto } from '../../suppliers/dto/supplier-ref.res.dto.js';

@Exclude()
export class QuotationLastPurchaseResDto {
  @Expose()
  @UUIDField()
  itemId!: string;

  @Expose()
  @ClassField(() => SupplierRefResDto)
  supplier!: SupplierRefResDto;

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
